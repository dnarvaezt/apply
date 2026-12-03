import { createHash, randomBytes } from "node:crypto";
import { eq, getTableColumns, sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { isPgUniqueViolation } from "../../pg-errors.ts";
import {
  applicationEvents,
  applications,
  channels,
  companies,
  contacts,
  createDb,
  cvs,
  gmailSyncState,
  outboundEmails,
  platforms,
  profileChunks,
  profiles,
  vacancies,
  vacancyContacts,
} from "../index.ts";

const db = createDb(inject("testDatabaseUrl"));

async function defaultProfileId(): Promise<number> {
  const [row] = await db
    .select({ id: profiles.id })
    .from(profiles)
    .where(eq(profiles.isDefault, true))
    .limit(1);
  if (!row) throw new Error("perfil por defecto no sembrado");
  return row.id;
}

async function platformId(slug = "linkedin"): Promise<number> {
  const [row] = await db.select().from(platforms).where(eq(platforms.slug, slug));
  if (!row) throw new Error(`plataforma ${slug} no sembrada`);
  return row.id;
}

async function newVacancy(overrides: Partial<typeof vacancies.$inferInsert> = {}) {
  const [row] = await db
    .insert(vacancies)
    .values({
      profileId: await defaultProfileId(),
      platformId: await platformId(),
      source: "url",
      sourceUrl: "https://example.com/job/1",
      title: "Ingeniero",
      ...overrides,
    })
    .returning();
  if (!row) throw new Error("vacante no creada");
  return row;
}

async function newApplication(vacancyId: number) {
  const [row] = await db.insert(applications).values({ vacancyId }).returning();
  if (!row) throw new Error("postulación no creada");
  return row;
}

async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    // drizzle envuelve el error de postgres.js en `cause`.
    const cause = (error as { cause?: Error }).cause;
    return `${(error as Error).message} ${cause?.message ?? ""}`;
  }
  throw new Error("se esperaba un rechazo de la base de datos");
}

describe("esquema real contra Postgres + pgvector", () => {
  beforeEach(async () => {
    // Las tablas semilla (platforms, channels) y el perfil por defecto se conservan.
    await db.execute(sql`TRUNCATE
      vacancy_status_changes, vacancy_contacts, application_events, outbound_emails, match_reports, cvs,
      applications, contacts, vacancies, companies, profile_chunks, gmail_sync_state
      RESTART IDENTITY CASCADE`);
    await db.execute(sql`DELETE FROM profiles WHERE NOT is_default`);
  });

  afterAll(async () => {
    await db.$client.end();
  });

  it("AC-002: guarda dos postulaciones para la misma vacante", async () => {
    const vacancy = await newVacancy();
    await newApplication(vacancy.id);
    await newApplication(vacancy.id);
    const rows = await db.select().from(applications).where(eq(applications.vacancyId, vacancy.id));
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.status === "applied")).toBe(true);
    expect(rows[0]?.updatedAt).toBeInstanceOf(Date);
    expect(rows[0]?.classifiedAt).toBeNull();
  });

  it("AC-003: rechaza status = 'draft' y acepta los nueve estados", async () => {
    const vacancy = await newVacancy();
    const message = await rejection(
      db.execute(
        sql`INSERT INTO applications (vacancy_id, status) VALUES (${vacancy.id}, 'draft')`,
      ),
    );
    expect(message).toMatch(/invalid input value for enum|draft/i);

    const statuses = [
      "applied",
      "contacted",
      "interview",
      "offer",
      "offer_accepted",
      "offer_declined",
      "rejected",
      "withdrawn",
      "closed",
    ] as const;
    for (const status of statuses) {
      await db.insert(applications).values({ vacancyId: vacancy.id, status });
    }
    expect(await db.select().from(applications)).toHaveLength(statuses.length);
  });

  it("#19: un correo es borrador de un CV o pertenece a una postulación, nunca de ninguno", async () => {
    const [cv] = await db
      .insert(cvs)
      .values({ profileId: await defaultProfileId(), content: "# CV", language: "es" })
      .returning({ id: cvs.id });
    if (!cv) throw new Error("cv no creado");
    const draft = { subject: "Postulación", body: "Hola", language: "es" };
    await db.insert(outboundEmails).values({ ...draft, cvId: cv.id, toAddress: null });
    const message = await rejection(db.insert(outboundEmails).values(draft));
    expect(message).toMatch(/outbound_emails_owner/);
  });

  it("AC-004: message_id_header UNIQUE y gmail_message_id admite NULL repetido", async () => {
    const app = await newApplication((await newVacancy()).id);
    const email = {
      applicationId: app.id,
      toAddress: "rrhh@example.com",
      subject: "Postulación",
      body: "Hola",
      language: "es",
      messageIdHeader: "<abc@example.com>",
    };
    await db.insert(outboundEmails).values(email);
    const message = await rejection(db.insert(outboundEmails).values(email));
    expect(message).toMatch(/duplicate key|unique/i);

    const event = {
      applicationId: app.id,
      type: "applied",
      occurredAt: new Date(),
      source: "auto" as const,
    };
    await db.insert(applicationEvents).values([
      { ...event, type: "applied" },
      { ...event, type: "contacted" },
    ]);
    expect(await db.select().from(applicationEvents)).toHaveLength(2);

    const withId = { ...event, gmailMessageId: "gm-1" } as typeof applicationEvents.$inferInsert;
    await db.insert(applicationEvents).values(withId);
    expect(await rejection(db.insert(applicationEvents).values(withId))).toMatch(
      /duplicate key|unique/i,
    );
  });

  it("AC-004: los eventos aceptan reopened y rechazan tipos o fuentes inválidos", async () => {
    const app = await newApplication((await newVacancy()).id);
    await db.insert(applicationEvents).values({
      applicationId: app.id,
      type: "reopened",
      occurredAt: new Date(),
      source: "manual",
    });
    expect(
      await rejection(
        db.execute(
          sql`INSERT INTO application_events (application_id, type, occurred_at, source) VALUES (${app.id}, 'draft', now(), 'auto')`,
        ),
      ),
    ).toMatch(/enum/i);
    expect(
      await rejection(
        db.execute(
          sql`INSERT INTO application_events (application_id, type, occurred_at, source) VALUES (${app.id}, 'applied', now(), 'robot')`,
        ),
      ),
    ).toMatch(/enum/i);
  });

  it("REQ-008: application_events es append-only (UPDATE y DELETE fallan)", async () => {
    const app = await newApplication((await newVacancy()).id);
    const [event] = await db
      .insert(applicationEvents)
      .values({ applicationId: app.id, type: "applied", occurredAt: new Date(), source: "auto" })
      .returning();
    if (!event) throw new Error("evento no creado");
    expect(
      await rejection(
        db.update(applicationEvents).set({ notes: "x" }).where(eq(applicationEvents.id, event.id)),
      ),
    ).toMatch(/append-only/i);
    expect(
      await rejection(db.delete(applicationEvents).where(eq(applicationEvents.id, event.id))),
    ).toMatch(/append-only/i);
    expect(Object.keys(getTableColumns(applicationEvents))).not.toContain("updatedAt");
  });

  it("AC-005: guarda y lee un PDF con su sha256 sin pérdida de bytes", async () => {
    const app = await newApplication((await newVacancy()).id);
    const pdf = Buffer.concat([
      Buffer.from("%PDF-1.7\n"),
      randomBytes(4096),
      Buffer.from([0, 255, 0]),
    ]);
    const sha = createHash("sha256").update(pdf).digest("hex");
    await db.insert(outboundEmails).values({
      applicationId: app.id,
      toAddress: "rrhh@example.com",
      subject: "CV",
      body: "Adjunto",
      language: "es",
      pdf,
      pdfSha256: sha,
    });
    const [row] = await db.select().from(outboundEmails);
    expect(row?.status).toBe("draft");
    expect(Buffer.compare(Buffer.from(row?.pdf ?? []), pdf)).toBe(0);
    expect(
      createHash("sha256")
        .update(Buffer.from(row?.pdf ?? []))
        .digest("hex"),
    ).toBe(row?.pdfSha256);
  });

  it("REQ-011: outbound_emails.status solo admite draft|sending|sent|failed", async () => {
    const app = await newApplication((await newVacancy()).id);
    for (const status of ["draft", "sending", "sent", "failed"] as const) {
      await db.insert(outboundEmails).values({
        applicationId: app.id,
        toAddress: "a@b.c",
        subject: "s",
        body: "b",
        language: "es",
        status,
      });
    }
    expect(
      await rejection(
        db.execute(
          sql`INSERT INTO outbound_emails (application_id, to_address, subject, body, language, status) VALUES (${app.id}, 'a@b.c', 's', 'b', 'es', 'queued')`,
        ),
      ),
    ).toMatch(/enum/i);
  });

  it("AC-006: guarda un vector de 384 dimensiones y rechaza otra dimensión", async () => {
    const pid = await defaultProfileId();
    const embedding = Array.from({ length: 384 }, (_, i) => i / 384);
    await db.insert(profileChunks).values({
      profileId: pid,
      sourcePath: "profile/a.md",
      sourceHash: "h1",
      chunkIndex: 0,
      content: "texto",
      embedding,
      embedModel: "Xenova/all-MiniLM-L6-v2",
    });
    const [row] = await db.select().from(profileChunks);
    expect(row?.embedding).toHaveLength(384);
    expect(row?.embedding?.[1]).toBeCloseTo(1 / 384, 5);
    expect(row?.embedModel).toBe("Xenova/all-MiniLM-L6-v2");

    const wrong = Array.from({ length: 383 }, () => 0.1);
    const message = await rejection(
      db.insert(profileChunks).values({
        profileId: pid,
        sourcePath: "profile/a.md",
        sourceHash: "h1",
        chunkIndex: 1,
        content: "texto",
        embedding: wrong,
        embedModel: "m",
      }),
    );
    expect(message).toMatch(/dimensions|384/i);
  });

  it("AC-007: lee las plataformas y canales sembrados", async () => {
    const channelSlugs = (await db.select().from(channels)).map((c) => c.slug).sort();
    expect(channelSlugs).toEqual(["ats", "email", "linkedin", "other", "phone", "whatsapp"]);
    const platformSlugs = (await db.select().from(platforms)).map((p) => p.slug);
    expect(platformSlugs).toContain("linkedin");
  });

  it("REQ-002/009: admite plataformas y canales nuevos sin cambiar el esquema", async () => {
    await db.insert(platforms).values({ slug: "indeed", name: "Indeed" });
    await db.insert(channels).values({ slug: "telegram", name: "Telegram" });
    expect(await platformId("indeed")).toBeGreaterThan(0);
    await db.delete(platforms).where(eq(platforms.slug, "indeed"));
    await db.delete(channels).where(eq(channels.slug, "telegram"));
  });

  it("AC-008: vacante sin fecha (unknown) y vacante con poster y fecha relativa", async () => {
    const unknown = await newVacancy({ postedAt: null, postedAtPrecision: "unknown" });
    expect(unknown.postedAt).toBeNull();
    expect(unknown.postedAtPrecision).toBe("unknown");

    const relative = await newVacancy({
      sourceUrl: "https://example.com/job/2",
      postedAt: new Date("2026-11-20T00:00:00Z"),
      postedAtPrecision: "relative",
      posterName: "Ana Pérez",
      posterTitle: "Tech Recruiter",
      posterProfileUrl: "https://linkedin.com/in/ana",
    });
    const [row] = await db.select().from(vacancies).where(eq(vacancies.id, relative.id));
    expect(row?.posterName).toBe("Ana Pérez");
    expect(row?.posterTitle).toBe("Tech Recruiter");
    expect(row?.posterProfileUrl).toBe("https://linkedin.com/in/ana");
    expect(row?.postedAtPrecision).toBe("relative");
    expect(row?.source).toBe("url");

    expect(
      await rejection(
        db.execute(
          sql`INSERT INTO vacancies (profile_id, platform_id, source, source_url, title, posted_at_precision) VALUES (${await defaultProfileId()}, ${await platformId()}, 'url', 'u', 't', 'approx')`,
        ),
      ),
    ).toMatch(/enum/i);
  });

  it("AC-009: registra un contacto marcado como inicio de proceso y lo recupera", async () => {
    const pid = await defaultProfileId();
    const [company] = await db
      .insert(companies)
      .values({ profileId: pid, name: "Acme", normalizedName: "acme" })
      .returning();
    const [contact] = await db
      .insert(contacts)
      .values({ profileId: pid, companyId: company?.id, name: "Luis", email: "luis@acme.com" })
      .returning();
    const [other] = await db.insert(contacts).values({ profileId: pid, name: "Marta" }).returning();
    const vacancy = await newVacancy({ companyId: company?.id });
    if (!contact || !other) throw new Error("contactos no creados");
    await db.insert(vacancyContacts).values([
      { vacancyId: vacancy.id, contactId: contact.id, isProcessStart: true },
      { vacancyId: vacancy.id, contactId: other.id },
    ]);
    const [start] = await db
      .select({ name: contacts.name, email: contacts.email })
      .from(vacancyContacts)
      .innerJoin(contacts, eq(contacts.id, vacancyContacts.contactId))
      .where(eq(vacancyContacts.isProcessStart, true));
    expect(start).toEqual({ name: "Luis", email: "luis@acme.com" });
  });

  it("REQ-010: solo un contacto puede ser inicio de proceso por vacante", async () => {
    const pid = await defaultProfileId();
    const [a] = await db.insert(contacts).values({ profileId: pid, name: "A" }).returning();
    const [b] = await db.insert(contacts).values({ profileId: pid, name: "B" }).returning();
    const vacancy = await newVacancy();
    if (!a || !b) throw new Error("contactos no creados");
    await db
      .insert(vacancyContacts)
      .values({ vacancyId: vacancy.id, contactId: a.id, isProcessStart: true });
    expect(
      await rejection(
        db
          .insert(vacancyContacts)
          .values({ vacancyId: vacancy.id, contactId: b.id, isProcessStart: true }),
      ),
    ).toMatch(/duplicate key|unique/i);
  });

  it("AC-010: gmail_sync_state no tiene columnas de token", () => {
    const names = getTableConfig(gmailSyncState).columns.map((c) => c.name);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => /token|secret|refresh|credential/i.test(n))).toEqual([]);
  });

  it("AC-010: la base real de gmail_sync_state no tiene columnas de token", async () => {
    const rows = await db.execute(
      sql`SELECT column_name FROM information_schema.columns WHERE table_name = 'gmail_sync_state'`,
    );
    const names = [...rows].map((r) => String(r.column_name));
    expect(names).toContain("history_id");
    expect(names.filter((n) => /token|secret|refresh|credential/i.test(n))).toEqual([]);
  });

  it("REQ-004: cvs no guarda el binario del PDF", async () => {
    const rows = await db.execute(
      sql`SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'cvs'`,
    );
    expect([...rows].filter((r) => r.data_type === "bytea")).toEqual([]);
  });

  it("REQ-005: match_reports se liga a cv_id y guarda modelo, embed_model y pesos", async () => {
    const vacancy = await newVacancy();
    const cvRows = await db.execute(
      sql`INSERT INTO cvs (profile_id, vacancy_id, content, language) VALUES (${await defaultProfileId()}, ${vacancy.id}, '# CV', 'es') RETURNING id`,
    );
    const cvId = Number([...cvRows][0]?.id);
    await db.execute(
      sql`INSERT INTO match_reports (cv_id, vacancy_id, score, summary, model, embed_model, weights, cv_hash, report)
          VALUES (${cvId}, ${vacancy.id}, 0.8, 'ok', 'claude', 'minilm', ${JSON.stringify({ skills: 0.6, seniority: 0.4 })}::jsonb, 'h', '{}'::jsonb)`,
    );
    const rows = await db.execute(sql`SELECT model, embed_model, weights FROM match_reports`);
    expect([...rows][0]).toMatchObject({
      model: "claude",
      embed_model: "minilm",
      weights: { skills: 0.6, seniority: 0.4 },
    });
    expect(
      await rejection(
        db.execute(
          sql`INSERT INTO match_reports (cv_id, vacancy_id, score, summary, model, embed_model, weights, cv_hash, report) VALUES (99999, ${vacancy.id}, 0.5, 's', 'm', 'e', '{}'::jsonb, 'h', '{}'::jsonb)`,
        ),
      ),
    ).toMatch(/foreign key|violates/i);
  });

  it("#98 AC-001: profiles tiene columnas esperadas, admite varios secundarios y solo un default", async () => {
    const cols = await db.execute(
      sql`SELECT column_name FROM information_schema.columns WHERE table_name = 'profiles' ORDER BY column_name`,
    );
    expect([...cols].map((r) => String(r.column_name))).toEqual([
      "created_at",
      "id",
      "is_default",
      "name",
      "updated_at",
    ]);

    const inserted = await db
      .insert(profiles)
      .values([
        { name: "Frontend", isDefault: false },
        { name: "Backend", isDefault: false },
      ])
      .returning();
    expect(inserted).toHaveLength(2);

    const err = await rejection(
      db.insert(profiles).values({ name: "Otro default", isDefault: true }),
    );
    expect(err).toMatch(/profiles_default_uq|duplicate key|unique/i);
  });

  it("#98 AC-002/AC-004: beforeEach limpia secundarios y profile_id aísla profile_chunks sin tocar globales", async () => {
    // Tras el test anterior, solo debe quedar el perfil por defecto intacto (AC-004).
    const existingProfiles = await db.select().from(profiles);
    expect(existingProfiles).toHaveLength(1);
    expect(existingProfiles[0]?.isDefault).toBe(true);

    const defaultId = await defaultProfileId();
    const [secondary] = await db
      .insert(profiles)
      .values({ name: "Secundario", isDefault: false })
      .returning();
    if (!secondary) throw new Error("perfil secundario no creado");

    const embedding = Array.from({ length: 384 }, () => 0.25);
    await db.insert(profileChunks).values([
      {
        profileId: defaultId,
        sourcePath: "00-resumen.md",
        sourceHash: "h1",
        chunkIndex: 0,
        content: "perfil 1",
        embedding,
        embedModel: "m",
      },
      {
        profileId: secondary.id,
        sourcePath: "00-resumen.md",
        sourceHash: "h2",
        chunkIndex: 0,
        content: "perfil 2",
        embedding,
        embedModel: "m",
      },
    ]);
    expect(await db.select().from(profileChunks)).toHaveLength(2);

    // Duplicado en el mismo perfil debe fallar por profile_chunks_profile_source_chunk_uq.
    expect(
      await rejection(
        db.insert(profileChunks).values({
          profileId: defaultId,
          sourcePath: "00-resumen.md",
          sourceHash: "h3",
          chunkIndex: 0,
          content: "duplicado",
          embedding,
          embedModel: "m",
        }),
      ),
    ).toMatch(/profile_chunks_profile_source_chunk_uq|duplicate key|unique/i);

    // NOT NULL y FK en vacancies, cvs, contacts, companies y profile_chunks.
    expect(
      await rejection(
        db.execute(
          sql`INSERT INTO vacancies (platform_id, source, title) VALUES (${await platformId()}, 'manual', 't')`,
        ),
      ),
    ).toMatch(/not-null|null value/i);
    expect(
      await rejection(db.execute(sql`INSERT INTO cvs (content, language) VALUES ('# CV', 'es')`)),
    ).toMatch(/not-null|null value/i);
    expect(
      await rejection(db.execute(sql`INSERT INTO contacts (name) VALUES ('Sin perfil')`)),
    ).toMatch(/not-null|null value/i);
    expect(
      await rejection(
        db.execute(sql`INSERT INTO contacts (profile_id, name) VALUES (999999, 'FK inválida')`),
      ),
    ).toMatch(/foreign key|violates/i);
    expect(
      await rejection(
        db.execute(sql`INSERT INTO companies (name, normalized_name) VALUES ('Sin perfil', 'sin')`),
      ),
    ).toMatch(/not-null|null value/i);
    expect(
      await rejection(
        db.execute(
          sql`INSERT INTO companies (profile_id, name, normalized_name) VALUES (999999, 'FK inválida', 'fk')`,
        ),
      ),
    ).toMatch(/foreign key|violates/i);

    // Tablas globales no tienen profile_id (companies ya pertenece a un perfil en #107).
    const globalProfileCols = await db.execute(
      sql`SELECT table_name FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name IN ('platforms', 'channels', 'gmail_sync_state')
            AND column_name = 'profile_id'`,
    );
    expect([...globalProfileCols]).toEqual([]);
  });

  it("#107 AC-001: companies exige profile_id y normalized_name NOT NULL, guarda metadatos y aísla unicidad por perfil", async () => {
    const pid = await defaultProfileId();
    const [other] = await db
      .insert(profiles)
      .values({ name: "Secundario", isDefault: false })
      .returning();
    if (!other) throw new Error("perfil secundario no creado");

    expect(
      await rejection(
        db.execute(sql`INSERT INTO companies (profile_id, name) VALUES (${pid}, 'Sin clave')`),
      ),
    ).toMatch(/not-null|null value/i);

    const archivedAt = new Date("2026-04-01T00:00:00Z");
    const [created] = await db
      .insert(companies)
      .values({
        profileId: pid,
        name: "Acme",
        normalizedName: "acme",
        sector: "Fintech",
        location: "Bogotá",
        notes: "Buen equipo",
        archivedAt,
      })
      .returning();
    expect(created).toMatchObject({
      profileId: pid,
      name: "Acme",
      normalizedName: "acme",
      sector: "Fintech",
      location: "Bogotá",
      notes: "Buen equipo",
    });
    expect(created?.archivedAt?.toISOString()).toBe(archivedAt.toISOString());

    // Mismo normalized_name permitido en otro perfil.
    const [otherCompany] = await db
      .insert(companies)
      .values({ profileId: other.id, name: "Acme", normalizedName: "acme" })
      .returning();
    expect(otherCompany?.profileId).toBe(other.id);

    // Duplicado en el mismo perfil rechazado por companies_profile_normalized_uq (23505).
    let caught: unknown;
    try {
      await db.insert(companies).values({ profileId: pid, name: "ACME", normalizedName: "acme" });
    } catch (err) {
      caught = err;
    }
    expect(isPgUniqueViolation(caught, "companies_profile_normalized_uq")).toBe(true);
  });

  it("#107 AC-002: vacancies persiste salary, modality, archived_at y aplica índice único parcial activo por (profile_id, source_url)", async () => {
    const pid = await defaultProfileId();
    const [other] = await db
      .insert(profiles)
      .values({ name: "Secundario", isDefault: false })
      .returning();
    if (!other) throw new Error("perfil secundario no creado");

    const url = "https://www.linkedin.com/jobs/view/12345/";
    const active = await newVacancy({
      profileId: pid,
      sourceUrl: url,
      salary: "USD 5000 - 6000",
      modality: "remote",
    });
    expect(active.salary).toBe("USD 5000 - 6000");
    expect(active.modality).toBe("remote");
    expect(active.archivedAt).toBeNull();

    // Modalidad inválida rechazada por enum vacancy_modality.
    expect(
      await rejection(
        db.execute(
          sql`INSERT INTO vacancies (profile_id, platform_id, source, title, modality)
              VALUES (${pid}, ${await platformId()}, 'manual', 't', 'flexible')`,
        ),
      ),
    ).toMatch(/enum/i);

    // Duplicada activa en el mismo perfil -> rechazada por vacancies_profile_source_url_uq (23505).
    let caught: unknown;
    try {
      await newVacancy({ profileId: pid, sourceUrl: url, modality: "hybrid" });
    } catch (err) {
      caught = err;
    }
    expect(isPgUniqueViolation(caught, "vacancies_profile_source_url_uq")).toBe(true);

    // Misma URL archivada en el mismo perfil -> permitida.
    const archived = await newVacancy({
      profileId: pid,
      sourceUrl: url,
      modality: "onsite",
      archivedAt: new Date("2026-03-01T00:00:00Z"),
    });
    expect(archived.archivedAt).toBeInstanceOf(Date);

    // Misma URL activa en otro perfil -> permitida.
    const otherProfile = await newVacancy({ profileId: other.id, sourceUrl: url });
    expect(otherProfile.profileId).toBe(other.id);

    // Múltiples NULL en source_url dentro del mismo perfil -> permitidos.
    const nullA = await newVacancy({ profileId: pid, sourceUrl: null });
    const nullB = await newVacancy({ profileId: pid, sourceUrl: null });
    expect(nullA.id).not.toBe(nullB.id);
  });

  it("#107 AC-003: application_events_append_only permite DELETE solo con SET LOCAL apply.allow_profile_purge = 'on'", async () => {
    const app = await newApplication((await newVacancy()).id);
    const [event] = await db
      .insert(applicationEvents)
      .values({ applicationId: app.id, type: "applied", occurredAt: new Date(), source: "manual" })
      .returning();
    if (!event) throw new Error("evento no creado");

    expect(
      await rejection(
        db.transaction(async (tx) => {
          await tx.execute(sql`SET LOCAL apply.allow_profile_purge = 'on'`);
          await tx
            .update(applicationEvents)
            .set({ notes: "no permitido" })
            .where(eq(applicationEvents.id, event.id));
        }),
      ),
    ).toMatch(/append-only/i);

    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL apply.allow_profile_purge = 'on'`);
      await tx.delete(applicationEvents).where(eq(applicationEvents.id, event.id));
    });

    expect(await db.select().from(applicationEvents)).toEqual([]);
  });
});
