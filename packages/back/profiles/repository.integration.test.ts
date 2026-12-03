import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  applicationEvents,
  applications,
  companies,
  contacts,
  cvs,
  matchReports,
  outboundEmails,
  platforms,
  profileChunks,
  profiles,
  vacancies,
  vacancyContacts,
  vacancyStatusChanges,
} from "#db";
import { createApplicationsRepository } from "../applications/repository.ts";
import { createProfileChunksRepository } from "../rag/repository.ts";
import { createIsolatedDb, type IsolatedDb } from "../test/test-db.ts";
import { createProfilesRepository, resolveDefaultProfileId } from "./repository.ts";

let iso: IsolatedDb;
let platformId: number;

function fakeVector(seed: number): number[] {
  const vec = new Array<number>(384).fill(0);
  vec[0] = 1;
  vec[1] = seed;
  return vec;
}

async function seedFullProfileData(profileId: number, tag: string) {
  const [company] = await iso.db
    .insert(companies)
    .values({
      profileId,
      name: `Empresa ${tag}`,
      normalizedName: `empresa-${tag.toLowerCase()}`,
    })
    .returning();

  const [vacancy1, vacancy2] = await iso.db
    .insert(vacancies)
    .values([
      {
        profileId,
        platformId,
        source: "manual",
        companyId: company.id,
        title: `Vacante 1 ${tag}`,
      },
      {
        profileId,
        platformId,
        source: "manual",
        companyId: company.id,
        title: `Vacante 2 ${tag}`,
      },
    ])
    .returning();

  await iso.db.insert(vacancyStatusChanges).values({
    vacancyId: vacancy1.id,
    toStatus: "to_apply",
    source: "manual",
    occurredAt: new Date("2026-12-01T10:00:00.000Z"),
  });

  const [cvWithVacancy, orphanCv] = await iso.db
    .insert(cvs)
    .values([
      {
        profileId,
        vacancyId: vacancy1.id,
        title: `CV 1 ${tag}`,
        content: "# CV",
        language: "es",
      },
      {
        profileId,
        vacancyId: null,
        title: `CV Huérfano ${tag}`,
        content: "# CV",
        language: "es",
      },
    ])
    .returning();

  const [contact] = await iso.db
    .insert(contacts)
    .values({
      profileId,
      companyId: company.id,
      name: `Contacto ${tag}`,
      email: `${tag.toLowerCase()}@example.com`,
    })
    .returning();

  await iso.db.insert(vacancyContacts).values({
    vacancyId: vacancy1.id,
    contactId: contact.id,
    isProcessStart: true,
  });

  const [application] = await iso.db
    .insert(applications)
    .values({
      vacancyId: vacancy1.id,
      cvId: cvWithVacancy.id,
      status: "applied",
    })
    .returning();

  await iso.db.insert(applicationEvents).values({
    applicationId: application.id,
    type: "applied",
    occurredAt: new Date("2026-12-01T11:00:00.000Z"),
    source: "manual",
    contactId: contact.id,
  });

  await iso.db.insert(matchReports).values({
    cvId: cvWithVacancy.id,
    vacancyId: vacancy1.id,
    score: 0.9,
    model: "sonnet",
    embedModel: "test/embed",
    weights: { must: 1 },
    cvHash: "a".repeat(64),
    report: { requirements: [] },
  });

  await iso.db.insert(outboundEmails).values([
    {
      applicationId: application.id,
      cvId: cvWithVacancy.id,
      toAddress: `${tag.toLowerCase()}@example.com`,
      subject: `Postulación ${tag}`,
      body: "Hola",
      language: "es",
      status: "sent",
    },
    {
      applicationId: null,
      cvId: orphanCv.id,
      toAddress: null,
      subject: `Borrador CV ${tag}`,
      body: "Borrador",
      language: "es",
      status: "draft",
    },
    {
      applicationId: application.id,
      cvId: null,
      toAddress: `${tag.toLowerCase()}@example.com`,
      subject: `Solo app ${tag}`,
      body: "Seguimiento",
      language: "es",
      status: "draft",
    },
  ]);

  await iso.db.insert(profileChunks).values({
    profileId,
    sourcePath: "00-perfil.md",
    sourceHash: "b".repeat(64),
    chunkIndex: 0,
    content: `Perfil ${tag}`,
    embedding: fakeVector(profileId),
    embedModel: "test/embed",
  });

  return { company, vacancy1, vacancy2, cvWithVacancy, orphanCv, contact, application };
}

beforeAll(async () => {
  iso = await createIsolatedDb();
  const [platform] = await iso.db.select({ id: platforms.id }).from(platforms).limit(1);
  if (!platform) throw new Error("falta plataforma sembrada");
  platformId = platform.id;
});

beforeEach(async () => {
  await iso.db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('apply.allow_profile_purge', 'on', true)`);
    await tx.delete(outboundEmails);
    await tx.delete(matchReports);
    await tx.delete(applicationEvents);
    await tx.delete(applications);
    await tx.delete(vacancyContacts);
    await tx.delete(cvs);
    await tx.delete(vacancies);
    await tx.delete(contacts);
    await tx.delete(companies);
    await tx.delete(profileChunks);
  });
  const rows = await iso.db.select().from(profiles);
  const keep = rows.find((r) => r.isDefault) ?? rows[0];
  if (!keep) throw new Error("falta perfil base");
  for (const row of rows) {
    if (row.id !== keep.id) {
      await iso.db.delete(profiles).where(eq(profiles.id, row.id));
    }
  }
  await iso.db
    .update(profiles)
    .set({ name: "Mi perfil", isDefault: true })
    .where(eq(profiles.id, keep.id));
});

afterAll(async () => {
  await iso.drop();
});

describe("profiles repository", () => {
  it("obtiene el perfil por defecto sembrado y resuelve su id dinámicamente", async () => {
    const repo = createProfilesRepository(iso.db);
    const def = await repo.getDefault();
    expect(def).not.toBeNull();
    expect(def?.name).toBe("Mi perfil");
    expect(def?.isDefault).toBe(true);
    expect(await resolveDefaultProfileId(iso.db)).toBe(Number(def?.id));
  });

  it("crea perfiles secundarios, lista con el default primero y consulta por id", async () => {
    const repo = createProfilesRepository(iso.db);
    const created = await repo.create({ name: "  Backend Senior  " });
    expect(created.name).toBe("Backend Senior");
    expect(created.isDefault).toBe(false);
    expect(Number(created.id)).toBeGreaterThan(0);

    const fetched = await repo.get(created.id);
    expect(fetched).toEqual(created);
    expect(await repo.get("999999")).toBeNull();
    expect(await repo.get("invalido")).toBeNull();
    expect(await repo.get("../1")).toBeNull();

    const list = await repo.list();
    expect(list).toHaveLength(2);
    expect(list[0]?.isDefault).toBe(true);
    expect(list[1]?.id).toBe(created.id);
  });

  it("rechaza crear perfiles con nombre vacío o solo espacios", async () => {
    const repo = createProfilesRepository(iso.db);
    await expect(repo.create({ name: "" })).rejects.toThrow(/nombre/i);
    await expect(repo.create({ name: "   " })).rejects.toThrow(/nombre/i);
  });

  it("resolveDefaultProfileId funciona cuando el perfil por defecto tiene id != 1", async () => {
    const repo = createProfilesRepository(iso.db);
    const second = await repo.create({ name: "Secundario" });
    const currentDefault = await repo.getDefault();
    if (!currentDefault) throw new Error("falta perfil default");

    await iso.db.transaction(async (tx) => {
      await tx
        .update(profiles)
        .set({ isDefault: false })
        .where(eq(profiles.id, Number(currentDefault.id)));
      await tx
        .update(profiles)
        .set({ isDefault: true })
        .where(eq(profiles.id, Number(second.id)));
      const resolved = await resolveDefaultProfileId(tx);
      expect(resolved).toBe(Number(second.id));
      expect(resolved).not.toBe(1);
      // Restauramos el estado para no afectar otros tests
      await tx
        .update(profiles)
        .set({ isDefault: false })
        .where(eq(profiles.id, Number(second.id)));
      await tx
        .update(profiles)
        .set({ isDefault: true })
        .where(eq(profiles.id, Number(currentDefault.id)));
    });
  });

  it("resolveDefaultProfileId falla si no existe ningún perfil por defecto", async () => {
    await iso.db
      .transaction(async (tx) => {
        await tx.update(profiles).set({ isDefault: false });
        await expect(resolveDefaultProfileId(tx)).rejects.toThrow(/perfil por defecto/i);
        throw new Error("rollback");
      })
      .catch((err: unknown) => {
        if (!(err instanceof Error) || err.message !== "rollback") throw err;
      });
  });

  it("AC-001: listSummaries devuelve conteos exactos por perfil sin mezclar datos", async () => {
    const repo = createProfilesRepository(iso.db);
    const def = await repo.getDefault();
    if (!def) throw new Error("falta perfil default");
    const second = await repo.create({ name: "Frontend" });

    await seedFullProfileData(Number(second.id), "Frontend");
    await iso.db.insert(companies).values({
      profileId: Number(def.id),
      name: "Solo Default",
      normalizedName: "solo-default",
    });

    const summaries = await repo.listSummaries();
    expect(summaries).toHaveLength(2);
    expect(summaries[0]).toMatchObject({
      id: def.id,
      isDefault: true,
      vacanciesCount: 0,
      cvsCount: 0,
      contactsCount: 0,
      companiesCount: 1,
    });
    expect(summaries[1]).toMatchObject({
      id: second.id,
      isDefault: false,
      vacanciesCount: 2,
      cvsCount: 2,
      contactsCount: 1,
      companiesCount: 1,
    });
  });

  it("AC-002: update renombra, promueve isDefault manteniendo único default y devuelve null si no existe", async () => {
    const repo = createProfilesRepository(iso.db);
    const def = await repo.getDefault();
    if (!def) throw new Error("falta perfil default");
    const second = await repo.create({ name: "Secundario" });

    const renamed = await repo.update(second.id, { name: "  Platform  " });
    expect(renamed).toMatchObject({ id: second.id, name: "Platform", isDefault: false });

    const promoted = await repo.update(second.id, { isDefault: true });
    expect(promoted).toMatchObject({ id: second.id, name: "Platform", isDefault: true });

    const all = await repo.list();
    expect(all.filter((p) => p.isDefault).map((p) => p.id)).toEqual([second.id]);
    expect(all[0]?.id).toBe(second.id);

    expect(await repo.update("999999", { name: "Nada" })).toBeNull();
    expect(await repo.update("invalido", { name: "Nada" })).toBeNull();
    await expect(repo.update(second.id, { name: "   " })).rejects.toThrow(/nombre/i);
  });

  it("AC-003: remove bloquea último perfil, responde not_found y promueve MIN(id) al borrar default", async () => {
    const repo = createProfilesRepository(iso.db);
    const first = await repo.getDefault();
    if (!first) throw new Error("falta perfil default");

    expect(await repo.remove(first.id)).toEqual({ status: "last_profile" });
    expect(await repo.remove("999999")).toEqual({ status: "not_found" });
    expect(await repo.remove("invalido")).toEqual({ status: "not_found" });

    const second = await repo.create({ name: "Segundo" });
    const third = await repo.create({ name: "Tercero" });

    // Eliminar el default (first) debe promover el MIN(id) restante (second)
    const delDefault = await repo.remove(first.id);
    expect(delDefault).toEqual({
      status: "deleted",
      deletedId: first.id,
      fallbackProfileId: second.id,
      promotedDefaultId: second.id,
      deletedVacancyIds: [],
    });
    expect((await repo.getDefault())?.id).toBe(second.id);

    // Eliminar un perfil no-default (third) mantiene el default actual sin promover
    const delNonDefault = await repo.remove(third.id);
    expect(delNonDefault).toEqual({
      status: "deleted",
      deletedId: third.id,
      fallbackProfileId: second.id,
      promotedDefaultId: null,
      deletedVacancyIds: [],
    });
  });

  it("AC-005: remove purga filas en todas las tablas dependientes verificadas dinámicamente contra pg_constraint sin tocar otros perfiles", async () => {
    const repo = createProfilesRepository(iso.db);
    const survivor = await repo.getDefault();
    if (!survivor) throw new Error("falta perfil default");
    const target = await repo.create({ name: "Para Purgar" });

    await seedFullProfileData(Number(survivor.id), "Survivor");
    const seededTarget = await seedFullProfileData(Number(target.id), "Target");

    const result = await repo.remove(target.id);
    expect(result.status).toBe("deleted");
    if (result.status !== "deleted") throw new Error("esperaba deleted");

    expect(result.deletedId).toBe(target.id);
    expect(result.fallbackProfileId).toBe(survivor.id);
    expect(result.promotedDefaultId).toBeNull();
    expect(result.deletedVacancyIds.sort()).toEqual(
      [String(seededTarget.vacancy1.id), String(seededTarget.vacancy2.id)].sort(),
    );

    // Descubrir dinámicamente todas las tablas con FK directa o transitiva hacia profiles
    const fkEdges = await iso.db.execute<{ child_table: string; parent_table: string }>(sql`
      SELECT child.relname AS child_table, parent.relname AS parent_table
      FROM pg_constraint c
      JOIN pg_class child ON child.oid = c.conrelid
      JOIN pg_class parent ON parent.oid = c.confrelid
      JOIN pg_namespace ns ON ns.oid = child.relnamespace
      WHERE c.contype = 'f' AND ns.nspname = 'public'
    `);

    const dependentTables = new Set<string>(["profiles"]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const edge of fkEdges) {
        if (dependentTables.has(edge.parent_table) && !dependentTables.has(edge.child_table)) {
          dependentTables.add(edge.child_table);
          changed = true;
        }
      }
    }

    // Asegurar que la introspección encontró todas las tablas esperadas
    for (const expectedTable of [
      "profiles",
      "companies",
      "vacancies",
      "vacancy_status_changes",
      "cvs",
      "contacts",
      "vacancy_contacts",
      "applications",
      "application_events",
      "match_reports",
      "outbound_emails",
      "profile_chunks",
    ]) {
      expect(dependentTables.has(expectedTable), expectedTable).toBe(true);
    }

    // Verificar 0 filas del perfil eliminado en todas las tablas con columna profile_id
    const colsWithProfileId = await iso.db.execute<{ table_name: string }>(sql`
      SELECT table_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'profile_id'
    `);
    for (const { table_name } of colsWithProfileId) {
      if (!dependentTables.has(table_name)) continue;
      const res = await iso.db.execute<{ cnt: number }>(
        sql`SELECT count(*)::int AS cnt FROM ${sql.identifier(table_name)} WHERE profile_id = ${Number(target.id)}`,
      );
      expect(res[0]?.cnt, `${table_name} residuales`).toBe(0);
    }

    // Verificar que las filas restantes en TODAS las tablas dependientes corresponden únicamente al sobreviviente
    const expectedSurvivorCounts: Record<string, number> = {
      profiles: 1,
      companies: 1,
      vacancies: 2,
      vacancy_status_changes: 1,
      cvs: 2,
      contacts: 1,
      vacancy_contacts: 1,
      applications: 1,
      application_events: 1,
      match_reports: 1,
      outbound_emails: 3,
      profile_chunks: 1,
    };

    for (const table of dependentTables) {
      const res = await iso.db.execute<{ cnt: number }>(
        sql`SELECT count(*)::int AS cnt FROM ${sql.identifier(table)}`,
      );
      expect(res[0]?.cnt, `conteo final en ${table}`).toBe(expectedSurvivorCounts[table]);
    }
  });

  it("AC-004: dos DELETE concurrentes sobre los últimos 2 perfiles dejan exactamente 1 perfil default sin deadlock", async () => {
    const repo = createProfilesRepository(iso.db);
    const first = await repo.getDefault();
    if (!first) throw new Error("falta perfil default");
    const second = await repo.create({ name: "Concurrente" });

    const [r1, r2] = await Promise.all([repo.remove(first.id), repo.remove(second.id)]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual(["deleted", "last_profile"]);

    const remaining = await repo.list();
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.isDefault).toBe(true);
  });

  it("AC-004: PATCH isDefault y DELETE concurrentes completan sin deadlock ni violación de unicidad", async () => {
    const repo = createProfilesRepository(iso.db);
    const p1 = await repo.getDefault();
    if (!p1) throw new Error("falta perfil default");
    const p2 = await repo.create({ name: "Dos" });
    const p3 = await repo.create({ name: "Tres" });

    const results = await Promise.all([
      repo.update(p2.id, { isDefault: true, name: "Dos Renombrado" }),
      repo.update(p3.id, { isDefault: true, name: "Tres Renombrado" }),
      repo.remove(p1.id),
    ]);

    expect(results[2].status).toBe("deleted");
    const remaining = await repo.list();
    expect(remaining.length).toBeGreaterThanOrEqual(1);
    expect(remaining.filter((p) => p.isDefault)).toHaveLength(1);
  });

  it("AC-004: DELETE concurrente con replySync (addEvent) y rebuild RAG (replace) completa sin deadlock (40P01)", async () => {
    const repo = createProfilesRepository(iso.db);
    const appsRepo = createApplicationsRepository(iso.db);
    const chunksRepo = createProfileChunksRepository(iso.db);
    const target = await repo.create({ name: "Activo en vuelo" });
    const targetId = Number(target.id);

    const seeded = await seedFullProfileData(targetId, "InFlight");

    const results = await Promise.allSettled([
      repo.remove(target.id),
      appsRepo.addEvent(
        String(seeded.application.id),
        {
          type: "contacted",
          source: "auto",
          channel: "email",
          gmailMessageId: `msg-${Date.now()}`,
        },
        targetId,
      ),
      chunksRepo.replace(
        targetId,
        [
          {
            path: "00-perfil.md",
            hash: "c".repeat(64),
            mtime: new Date(),
            chunks: [
              {
                id: "00-perfil.md#0",
                file: "00-perfil.md",
                heading: "Perfil",
                text: "Texto nuevo",
                vector: fakeVector(99),
              },
            ],
          },
        ],
        [],
        "test/embed",
      ),
    ]);

    for (const outcome of results) {
      if (outcome.status === "rejected") {
        const err = outcome.reason as { code?: string; cause?: { code?: string } };
        const code = err?.code ?? err?.cause?.code;
        expect(code).not.toBe("40P01");
      }
    }

    expect(results[0].status).toBe("fulfilled");
    if (results[0].status === "fulfilled") {
      expect(results[0].value.status).toBe("deleted");
    }
    expect(await repo.get(target.id)).toBeNull();
  });
});
