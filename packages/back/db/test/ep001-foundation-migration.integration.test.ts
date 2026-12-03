import { readFileSync } from "node:fs";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  applicationEvents,
  applications,
  companies,
  contacts,
  platforms,
  profiles,
  vacancies,
} from "#db";
import { createIsolatedDb, type IsolatedDb } from "../../test/test-db.ts";

// Migración 0015 (#107): aísla companies por profile_id, extiende vacancies y habilita purga en trigger.
const MIGRATION_PATH = path.resolve(import.meta.dirname, "../drizzle/0015_ep001_foundation.sql");

function loadStatements(): string[] {
  const migration = readFileSync(MIGRATION_PATH, "utf8");
  return migration
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter(Boolean);
}

const UNDO = `
  CREATE OR REPLACE FUNCTION "application_events_append_only"() RETURNS trigger AS $$
  BEGIN
    RAISE EXCEPTION 'application_events is append-only: % is not allowed', TG_OP
      USING ERRCODE = 'restrict_violation';
  END;
  $$ LANGUAGE plpgsql;
  DROP INDEX IF EXISTS "vacancies_profile_source_url_uq";
  DROP INDEX IF EXISTS "vacancies_archived_at_idx";
  ALTER TABLE "vacancies" DROP COLUMN IF EXISTS "archived_at";
  ALTER TABLE "vacancies" DROP COLUMN IF EXISTS "modality";
  ALTER TABLE "vacancies" DROP COLUMN IF EXISTS "salary";
  DROP TYPE IF EXISTS "public"."vacancy_modality";
  DROP INDEX IF EXISTS "companies_profile_normalized_uq";
  DROP INDEX IF EXISTS "companies_profile_id_idx";
  ALTER TABLE "companies" DROP CONSTRAINT IF EXISTS "companies_profile_id_profiles_id_fk";
  ALTER TABLE "companies" DROP COLUMN IF EXISTS "archived_at";
  ALTER TABLE "companies" DROP COLUMN IF EXISTS "notes";
  ALTER TABLE "companies" DROP COLUMN IF EXISTS "location";
  ALTER TABLE "companies" DROP COLUMN IF EXISTS "sector";
  ALTER TABLE "companies" DROP COLUMN IF EXISTS "profile_id";
  ALTER TABLE "companies" ALTER COLUMN "normalized_name" DROP NOT NULL;
  ALTER TABLE "companies" ADD CONSTRAINT "companies_normalized_name_unique" UNIQUE("normalized_name");
`;

let iso: IsolatedDb | undefined;

beforeEach(async () => {
  await iso?.drop();
  iso = await createIsolatedDb();
});

afterAll(async () => {
  await iso?.drop();
});

async function pgErrorCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (err) {
    const cause = (err as { cause?: { code?: string } }).cause;
    return cause?.code ?? (err as { code?: string }).code;
  }
  throw new Error("se esperaba un rechazo de PostgreSQL");
}

describe("migración 0015: aislamiento de empresas, vacantes y trigger (#107 AC-003/AC-005/AC-006)", () => {
  it("consolida duplicados globales, preserva normalized_name, clona empresas compartidas y asigna huérfanas", async () => {
    if (!iso) throw new Error("iso no inicializada");
    const db = iso.db;
    const statements = loadStatements();

    await db.execute(sql.raw(UNDO));

    const [defaultProfile] = await db
      .select({ id: profiles.id })
      .from(profiles)
      .where(eq(profiles.isDefault, true));
    if (!defaultProfile) throw new Error("perfil por defecto no sembrado");

    const [secondProfile] = await db
      .insert(profiles)
      .values({ name: "Secundario", isDefault: false })
      .returning();
    if (!secondProfile) throw new Error("perfil secundario no creado");

    const [thirdProfile] = await db
      .insert(profiles)
      .values({ name: "Tercero", isDefault: false })
      .returning();
    if (!thirdProfile) throw new Error("tercer perfil no creado");

    const [platform] = await db
      .select({ id: platforms.id })
      .from(platforms)
      .where(eq(platforms.slug, "linkedin"));
    if (!platform) throw new Error("plataforma linkedin no sembrada");

    // 1) Empresa con normalized_name existente no vacío -> debe preservarse intacto.
    const [preserved] = await db.execute<{ id: number }>(
      sql`INSERT INTO companies (name, normalized_name, website_url)
          VALUES ('Custom Corp', 'custom-key-preserved', 'https://custom.example') RETURNING id`,
    );
    const preservedId = Number(preserved?.id);

    // 2) Dos filas antiguas con normalized_name NULL/espacios que colisionan tras normalizar -> consolidar en MIN(id) y preservar website_url.
    const [dupA] = await db.execute<{ id: number }>(
      sql`INSERT INTO companies (name, normalized_name, website_url)
          VALUES ('ACME S.A.', NULL, NULL) RETURNING id`,
    );
    const [dupB] = await db.execute<{ id: number }>(
      sql`INSERT INTO companies (name, normalized_name, website_url)
          VALUES ('acme sa', '   ', 'https://acme.example') RETURNING id`,
    );
    const dupAId = Number(dupA?.id);
    const dupBId = Number(dupB?.id);

    // 3) Empresa compartida entre defaultProfile, secondProfile (vacante + contacto) y thirdProfile (solo contacto).
    const [shared] = await db.execute<{ id: number }>(
      sql`INSERT INTO companies (name, normalized_name, website_url)
          VALUES ('Globex Corp', 'globex corp', 'https://globex.example') RETURNING id`,
    );
    const sharedId = Number(shared?.id);

    // 4) Empresa huérfana (sin vacantes ni contactos) -> queda en perfil is_default.
    const [orphan] = await db.execute<{ id: number }>(
      sql`INSERT INTO companies (name, normalized_name)
          VALUES ('Orphan LLC', NULL) RETURNING id`,
    );
    const orphanId = Number(orphan?.id);

    // 5) Empresa con nombre solo espacios y normalized_name NULL -> fallback determinista company-<id>.
    const [blankName] = await db.execute<{ id: number }>(
      sql`INSERT INTO companies (name, normalized_name)
          VALUES ('   ', NULL) RETURNING id`,
    );
    const blankNameId = Number(blankName?.id);

    // Vínculos en vacancies y contacts antes de 0015.
    const [vacPreserved] = await db.execute<{ id: number }>(
      sql`INSERT INTO vacancies (profile_id, platform_id, source, title, company_id)
          VALUES (${secondProfile.id}, ${platform.id}, 'manual', 'Role Custom', ${preservedId}) RETURNING id`,
    );
    const [vacDupA] = await db.execute<{ id: number }>(
      sql`INSERT INTO vacancies (profile_id, platform_id, source, title, company_id)
          VALUES (${defaultProfile.id}, ${platform.id}, 'manual', 'Role Acme A', ${dupAId}) RETURNING id`,
    );
    const [vacDupB] = await db.execute<{ id: number }>(
      sql`INSERT INTO vacancies (profile_id, platform_id, source, title, company_id)
          VALUES (${defaultProfile.id}, ${platform.id}, 'manual', 'Role Acme B', ${dupBId}) RETURNING id`,
    );
    const [contactDupB] = await db.execute<{ id: number }>(
      sql`INSERT INTO contacts (profile_id, company_id, name)
          VALUES (${defaultProfile.id}, ${dupBId}, 'Ana Acme') RETURNING id`,
    );

    const [vacSharedP1] = await db.execute<{ id: number }>(
      sql`INSERT INTO vacancies (profile_id, platform_id, source, title, company_id)
          VALUES (${defaultProfile.id}, ${platform.id}, 'manual', 'Globex P1', ${sharedId}) RETURNING id`,
    );
    const [contactSharedP1] = await db.execute<{ id: number }>(
      sql`INSERT INTO contacts (profile_id, company_id, name)
          VALUES (${defaultProfile.id}, ${sharedId}, 'Luis P1') RETURNING id`,
    );
    const [vacSharedP2] = await db.execute<{ id: number }>(
      sql`INSERT INTO vacancies (profile_id, platform_id, source, title, company_id)
          VALUES (${secondProfile.id}, ${platform.id}, 'manual', 'Globex P2', ${sharedId}) RETURNING id`,
    );
    const [contactSharedP2] = await db.execute<{ id: number }>(
      sql`INSERT INTO contacts (profile_id, company_id, name)
          VALUES (${secondProfile.id}, ${sharedId}, 'Sofía P2') RETURNING id`,
    );
    const [contactSharedP3] = await db.execute<{ id: number }>(
      sql`INSERT INTO contacts (profile_id, company_id, name)
          VALUES (${thirdProfile.id}, ${sharedId}, 'Carlos P3') RETURNING id`,
    );

    // Ejecutar migración 0015 real.
    for (const statement of statements) {
      await db.execute(sql.raw(statement));
    }

    // Verificar preservación de normalized_name y asignación a secondProfile.
    const [preservedRow] = await db.select().from(companies).where(eq(companies.id, preservedId));
    expect(preservedRow?.normalizedName).toBe("custom-key-preserved");
    expect(preservedRow?.profileId).toBe(secondProfile.id);
    const [vacPreservedRow] = await db
      .select({ companyId: vacancies.companyId })
      .from(vacancies)
      .where(eq(vacancies.id, Number(vacPreserved?.id)));
    expect(vacPreservedRow?.companyId).toBe(preservedId);

    // Verificar consolidación de duplicados en MIN(id) preservando website_url y reapuntando vacantes y contactos.
    const [dupARow] = await db.select().from(companies).where(eq(companies.id, dupAId));
    const [dupBRow] = await db.select().from(companies).where(eq(companies.id, dupBId));
    expect(dupARow).toBeDefined();
    expect(dupARow?.normalizedName).toBe("acme sa");
    expect(dupARow?.websiteUrl).toBe("https://acme.example");
    expect(dupARow?.profileId).toBe(defaultProfile.id);
    expect(dupBRow).toBeUndefined();

    const [vacDupARow] = await db
      .select({ companyId: vacancies.companyId })
      .from(vacancies)
      .where(eq(vacancies.id, Number(vacDupA?.id)));
    const [vacDupBRow] = await db
      .select({ companyId: vacancies.companyId })
      .from(vacancies)
      .where(eq(vacancies.id, Number(vacDupB?.id)));
    const [contactDupBRow] = await db
      .select({ companyId: contacts.companyId })
      .from(contacts)
      .where(eq(contacts.id, Number(contactDupB?.id)));
    expect(vacDupARow?.companyId).toBe(dupAId);
    expect(vacDupBRow?.companyId).toBe(dupAId);
    expect(contactDupBRow?.companyId).toBe(dupAId);

    // Verificar clonación de empresa compartida entre perfiles (vacantes y contactos reapuntados).
    const globexRows = await db
      .select()
      .from(companies)
      .where(eq(companies.normalizedName, "globex corp"));
    expect(globexRows).toHaveLength(3);
    const globexP1 = globexRows.find((r) => r.profileId === defaultProfile.id);
    const globexP2 = globexRows.find((r) => r.profileId === secondProfile.id);
    const globexP3 = globexRows.find((r) => r.profileId === thirdProfile.id);
    expect(globexP1?.id).toBe(sharedId);
    expect(globexP2?.id).toBeDefined();
    expect(globexP2?.id).not.toBe(sharedId);
    expect(globexP2?.websiteUrl).toBe("https://globex.example");
    expect(globexP3?.id).toBeDefined();
    expect(globexP3?.id).not.toBe(sharedId);
    expect(globexP3?.id).not.toBe(globexP2?.id);

    const [vP1] = await db
      .select({ companyId: vacancies.companyId })
      .from(vacancies)
      .where(eq(vacancies.id, Number(vacSharedP1?.id)));
    const [cP1] = await db
      .select({ companyId: contacts.companyId })
      .from(contacts)
      .where(eq(contacts.id, Number(contactSharedP1?.id)));
    const [vP2] = await db
      .select({ companyId: vacancies.companyId })
      .from(vacancies)
      .where(eq(vacancies.id, Number(vacSharedP2?.id)));
    const [cP2] = await db
      .select({ companyId: contacts.companyId })
      .from(contacts)
      .where(eq(contacts.id, Number(contactSharedP2?.id)));
    const [cP3] = await db
      .select({ companyId: contacts.companyId })
      .from(contacts)
      .where(eq(contacts.id, Number(contactSharedP3?.id)));

    expect(vP1?.companyId).toBe(globexP1?.id);
    expect(cP1?.companyId).toBe(globexP1?.id);
    expect(vP2?.companyId).toBe(globexP2?.id);
    expect(cP2?.companyId).toBe(globexP2?.id);
    expect(cP3?.companyId).toBe(globexP3?.id);

    // Verificar huérfana y fallback determinista.
    const [orphanRow] = await db.select().from(companies).where(eq(companies.id, orphanId));
    expect(orphanRow?.profileId).toBe(defaultProfile.id);
    expect(orphanRow?.normalizedName).toBe("orphan llc");

    const [blankRow] = await db.select().from(companies).where(eq(companies.id, blankNameId));
    expect(blankRow?.profileId).toBe(defaultProfile.id);
    expect(blankRow?.normalizedName).toBe(`company-${blankNameId}`);
  });

  it("sanea source_url vacías/espacios a NULL y archiva duplicados antiguos antes del índice único parcial", async () => {
    if (!iso) throw new Error("iso no inicializada");
    const db = iso.db;
    const statements = loadStatements();

    await db.execute(sql.raw(UNDO));

    const [defaultProfile] = await db
      .select({ id: profiles.id })
      .from(profiles)
      .where(eq(profiles.isDefault, true));
    if (!defaultProfile) throw new Error("perfil por defecto no sembrado");

    const [secondProfile] = await db
      .insert(profiles)
      .values({ name: "Secundario", isDefault: false })
      .returning();
    if (!secondProfile) throw new Error("perfil secundario no creado");

    const [platform] = await db
      .select({ id: platforms.id })
      .from(platforms)
      .where(eq(platforms.slug, "linkedin"));
    if (!platform) throw new Error("plataforma linkedin no sembrada");

    // Dos vacantes con source_url vacío y solo espacios.
    const [emptyUrl] = await db.execute<{ id: number }>(
      sql`INSERT INTO vacancies (profile_id, platform_id, source, source_url, title)
          VALUES (${defaultProfile.id}, ${platform.id}, 'manual', '', 'Vacía') RETURNING id`,
    );
    const [spacesUrl] = await db.execute<{ id: number }>(
      sql`INSERT INTO vacancies (profile_id, platform_id, source, source_url, title)
          VALUES (${defaultProfile.id}, ${platform.id}, 'manual', '   ', 'Espacios') RETURNING id`,
    );

    // Tres vacantes duplicadas en el mismo perfil con misma URL en distintas fechas.
    const dupUrl = "https://www.linkedin.com/jobs/view/999/";
    const [older] = await db.execute<{ id: number }>(
      sql`INSERT INTO vacancies (profile_id, platform_id, source, source_url, title, created_at)
          VALUES (${defaultProfile.id}, ${platform.id}, 'url', ${dupUrl}, 'Vieja', '2026-01-01T00:00:00Z') RETURNING id`,
    );
    const [middle] = await db.execute<{ id: number }>(
      sql`INSERT INTO vacancies (profile_id, platform_id, source, source_url, title, created_at)
          VALUES (${defaultProfile.id}, ${platform.id}, 'url', ${dupUrl}, 'Media', '2026-02-01T00:00:00Z') RETURNING id`,
    );
    const [newest] = await db.execute<{ id: number }>(
      sql`INSERT INTO vacancies (profile_id, platform_id, source, source_url, title, created_at)
          VALUES (${defaultProfile.id}, ${platform.id}, 'url', ${dupUrl}, 'Reciente', '2026-03-01T00:00:00Z') RETURNING id`,
    );
    // Misma URL en otro perfil -> debe quedar activa.
    const [otherProfileVac] = await db.execute<{ id: number }>(
      sql`INSERT INTO vacancies (profile_id, platform_id, source, source_url, title, created_at)
          VALUES (${secondProfile.id}, ${platform.id}, 'url', ${dupUrl}, 'Otro perfil', '2026-01-01T00:00:00Z') RETURNING id`,
    );

    for (const statement of statements) {
      await db.execute(sql.raw(statement));
    }

    const byId = async (id: number) => {
      const [row] = await db
        .select({ sourceUrl: vacancies.sourceUrl, archivedAt: vacancies.archivedAt })
        .from(vacancies)
        .where(eq(vacancies.id, id));
      return row;
    };

    expect(await byId(Number(emptyUrl?.id))).toEqual({ sourceUrl: null, archivedAt: null });
    expect(await byId(Number(spacesUrl?.id))).toEqual({ sourceUrl: null, archivedAt: null });

    const olderRow = await byId(Number(older?.id));
    const middleRow = await byId(Number(middle?.id));
    const newestRow = await byId(Number(newest?.id));
    const otherRow = await byId(Number(otherProfileVac?.id));

    expect(olderRow?.archivedAt).toBeInstanceOf(Date);
    expect(middleRow?.archivedAt).toBeInstanceOf(Date);
    expect(newestRow?.archivedAt).toBeNull();
    expect(otherRow?.archivedAt).toBeNull();
  });

  it("habilita DELETE en application_events solo con apply.allow_profile_purge = 'on' manteniendo prohibido UPDATE", async () => {
    if (!iso) throw new Error("iso no inicializada");
    const db = iso.db;
    const statements = loadStatements();

    await db.execute(sql.raw(UNDO));
    for (const statement of statements) {
      await db.execute(sql.raw(statement));
    }

    const [defaultProfile] = await db
      .select({ id: profiles.id })
      .from(profiles)
      .where(eq(profiles.isDefault, true));
    const [platform] = await db
      .select({ id: platforms.id })
      .from(platforms)
      .where(eq(platforms.slug, "linkedin"));
    if (!defaultProfile || !platform) throw new Error("semillas ausentes");

    const [vac] = await db
      .insert(vacancies)
      .values({
        profileId: defaultProfile.id,
        platformId: platform.id,
        source: "manual",
        title: "Staff",
      })
      .returning();
    if (!vac) throw new Error("vacante no creada");
    const [app] = await db.insert(applications).values({ vacancyId: vac.id }).returning();
    if (!app) throw new Error("postulación no creada");
    const [ev1, ev2] = await db
      .insert(applicationEvents)
      .values([
        { applicationId: app.id, type: "applied", occurredAt: new Date(), source: "manual" },
        { applicationId: app.id, type: "contacted", occurredAt: new Date(), source: "manual" },
      ])
      .returning();
    if (!ev1 || !ev2) throw new Error("eventos no creados");

    // 23001 = restrict_violation
    expect(
      await pgErrorCode(
        db.update(applicationEvents).set({ notes: "hack" }).where(eq(applicationEvents.id, ev1.id)),
      ),
    ).toBe("23001");
    expect(
      await pgErrorCode(db.delete(applicationEvents).where(eq(applicationEvents.id, ev1.id))),
    ).toBe("23001");

    // Con setting 'off', DELETE sigue prohibido.
    expect(
      await pgErrorCode(
        db.transaction(async (tx) => {
          await tx.execute(sql`SET LOCAL apply.allow_profile_purge = 'off'`);
          await tx.delete(applicationEvents).where(eq(applicationEvents.id, ev1.id));
        }),
      ),
    ).toBe("23001");

    // Con setting 'on', UPDATE sigue prohibido.
    expect(
      await pgErrorCode(
        db.transaction(async (tx) => {
          await tx.execute(sql`SET LOCAL apply.allow_profile_purge = 'on'`);
          await tx
            .update(applicationEvents)
            .set({ notes: "hack" })
            .where(eq(applicationEvents.id, ev1.id));
        }),
      ),
    ).toBe("23001");

    // Con setting 'on', DELETE tiene éxito dentro de la transacción.
    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL apply.allow_profile_purge = 'on'`);
      await tx.delete(applicationEvents).where(eq(applicationEvents.id, ev1.id));
    });

    // Fuera de la transacción, DELETE vuelve a estar prohibido.
    expect(
      await pgErrorCode(db.delete(applicationEvents).where(eq(applicationEvents.id, ev2.id))),
    ).toBe("23001");
    const remaining = await db.select().from(applicationEvents);
    expect(remaining.map((r) => r.id)).toEqual([ev2.id]);
  });
});
