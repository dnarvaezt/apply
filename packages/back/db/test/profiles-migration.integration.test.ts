import { readFileSync } from "node:fs";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { contacts, cvs, platforms, profileChunks, profiles, vacancies } from "#db";
import { createIsolatedDb, type IsolatedDb } from "../../test/test-db.ts";

// La migración 0014 (#98) introduce la tabla `profiles` y hace backfill seguro de `profile_id`
// sobre datos existentes sin asumir `id = 1`.
const MIGRATION = readFileSync(
  path.resolve(import.meta.dirname, "../drizzle/0014_profiles.sql"),
  "utf8",
);

const STATEMENTS = MIGRATION.split("--> statement-breakpoint")
  .map((s) => s.trim())
  .filter(Boolean);

const UNDO = `
  DROP INDEX IF EXISTS "companies_profile_normalized_uq";
  DROP INDEX IF EXISTS "companies_profile_id_idx";
  DROP INDEX IF EXISTS "vacancies_profile_source_url_uq";
  DROP INDEX IF EXISTS "profile_chunks_profile_source_chunk_uq";
  DROP INDEX IF EXISTS "profile_chunks_profile_id_idx";
  DROP INDEX IF EXISTS "vacancies_profile_id_idx";
  DROP INDEX IF EXISTS "cvs_profile_id_idx";
  DROP INDEX IF EXISTS "contacts_profile_id_idx";
  ALTER TABLE "companies" DROP COLUMN IF EXISTS "profile_id";
  ALTER TABLE "vacancies" DROP COLUMN "profile_id";
  ALTER TABLE "cvs" DROP COLUMN "profile_id";
  ALTER TABLE "contacts" DROP COLUMN "profile_id";
  ALTER TABLE "profile_chunks" DROP COLUMN "profile_id";
  CREATE UNIQUE INDEX "profile_chunks_source_chunk_uq" ON "profile_chunks" USING btree ("source_path","chunk_index");
  DROP TABLE "profiles";
`;

let iso: IsolatedDb | undefined;

beforeEach(async () => {
  await iso?.drop();
  iso = await createIsolatedDb();
});

afterAll(async () => {
  await iso?.drop();
});

async function seedLegacyData(db: IsolatedDb["db"]) {
  await db.execute(sql.raw(UNDO));
  const [platform] = await db
    .select({ id: platforms.id })
    .from(platforms)
    .where(eq(platforms.slug, "linkedin"));
  if (!platform) throw new Error("plataforma linkedin no sembrada");

  const [vac] = await db.execute<{ id: number }>(
    sql`INSERT INTO vacancies (platform_id, source, title)
        VALUES (${platform.id}, 'manual', 'Staff Engineer') RETURNING id`,
  );
  const vacancyId = Number(vac?.id);
  const [cv] = await db.execute<{ id: number }>(
    sql`INSERT INTO cvs (vacancy_id, title, content, language)
        VALUES (${vacancyId}, 'CV Staff', '# CV', 'es') RETURNING id`,
  );
  const [contact] = await db.execute<{ id: number }>(
    sql`INSERT INTO contacts (name, email) VALUES ('Ana', 'ana@acme.com') RETURNING id`,
  );
  const vectorLiteral = `[${Array.from({ length: 384 }, () => "0.1").join(",")}]`;
  const [chunk] = await db.execute<{ id: number }>(
    sql`INSERT INTO profile_chunks (source_path, source_hash, chunk_index, content, embedding, embed_model)
        VALUES ('00-perfil.md', 'h1', 0, 'contenido', ${vectorLiteral}::vector, 'minilm') RETURNING id`,
  );
  return {
    vacancyId,
    cvId: Number(cv?.id),
    contactId: Number(contact?.id),
    chunkId: Number(chunk?.id),
  };
}

describe("migración 0014: perfiles y backfill seguro (#98 AC-003)", () => {
  it("hace backfill de vacancies, cvs, contacts y profile_chunks sin pérdida de datos", async () => {
    if (!iso) throw new Error("iso no inicializada");
    const seeded = await seedLegacyData(iso.db);

    for (const statement of STATEMENTS) {
      await iso.db.execute(sql.raw(statement));
    }

    const [defaultProfile] = await iso.db
      .select()
      .from(profiles)
      .where(eq(profiles.isDefault, true));
    expect(defaultProfile?.name).toBe("Mi perfil");
    const expectedId = defaultProfile?.id;
    expect(expectedId).toBeDefined();

    const [vac] = await iso.db
      .select({ id: vacancies.id, profileId: vacancies.profileId, title: vacancies.title })
      .from(vacancies);
    expect(vac).toEqual({ id: seeded.vacancyId, profileId: expectedId, title: "Staff Engineer" });

    const [cv] = await iso.db
      .select({ id: cvs.id, profileId: cvs.profileId, title: cvs.title })
      .from(cvs);
    expect(cv).toEqual({ id: seeded.cvId, profileId: expectedId, title: "CV Staff" });

    const [contact] = await iso.db
      .select({ id: contacts.id, profileId: contacts.profileId, name: contacts.name })
      .from(contacts);
    expect(contact).toEqual({ id: seeded.contactId, profileId: expectedId, name: "Ana" });

    const [chunk] = await iso.db
      .select({ id: profileChunks.id, profileId: profileChunks.profileId })
      .from(profileChunks);
    expect(chunk).toEqual({ id: seeded.chunkId, profileId: expectedId });
  });

  it("asigna el id real del perfil por defecto cuando dicho id != 1", async () => {
    if (!iso) throw new Error("iso no inicializada");
    await seedLegacyData(iso.db);

    // Ejecutamos CREATE TABLE + CREATE UNIQUE INDEX reales de 0014, ocupamos id=1 con un
    // perfil no-default, y continuamos con el INSERT y el backfill reales de 0014.
    const insertIndex = STATEMENTS.findIndex((s) => s.startsWith('INSERT INTO "profiles"'));
    expect(insertIndex).toBeGreaterThan(0);

    for (const statement of STATEMENTS.slice(0, insertIndex)) {
      await iso.db.execute(sql.raw(statement));
    }
    const [nonDefault] = await iso.db
      .insert(profiles)
      .values({ name: "Previo", isDefault: false })
      .returning();
    expect(nonDefault?.id).toBe(1);

    for (const statement of STATEMENTS.slice(insertIndex)) {
      await iso.db.execute(sql.raw(statement));
    }

    const [defaultProfile] = await iso.db
      .select()
      .from(profiles)
      .where(eq(profiles.isDefault, true));
    expect(defaultProfile?.id).toBeGreaterThan(1);
    const expectedId = defaultProfile?.id;

    const [vac] = await iso.db.select({ profileId: vacancies.profileId }).from(vacancies);
    const [cv] = await iso.db.select({ profileId: cvs.profileId }).from(cvs);
    const [contact] = await iso.db.select({ profileId: contacts.profileId }).from(contacts);
    const [chunk] = await iso.db.select({ profileId: profileChunks.profileId }).from(profileChunks);

    expect(vac?.profileId).toBe(expectedId);
    expect(cv?.profileId).toBe(expectedId);
    expect(contact?.profileId).toBe(expectedId);
    expect(chunk?.profileId).toBe(expectedId);
  });
});
