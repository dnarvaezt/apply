import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { companies, profiles } from "#db";
import { resolveDefaultProfileId } from "../profiles/repository.ts";
import { createIsolatedDb, type IsolatedDb } from "../test/test-db.ts";
import { upsertCompany } from "./repository.ts";

let iso: IsolatedDb;
let defaultProfileId: number;

beforeAll(async () => {
  iso = await createIsolatedDb();
  defaultProfileId = await resolveDefaultProfileId(iso.db);
});

afterAll(async () => {
  await iso.drop();
});

beforeEach(async () => {
  await iso.db.execute(sql`TRUNCATE vacancies, contacts, companies RESTART IDENTITY CASCADE`);
  await iso.db.execute(sql`DELETE FROM profiles WHERE NOT is_default`);
});

describe("upsertCompany (#107 AC-007)", () => {
  it("devuelve null sin crear empresas fantasma ante nombres vacíos o de solo espacios", async () => {
    expect(await upsertCompany(iso.db, "", defaultProfileId)).toBeNull();
    expect(await upsertCompany(iso.db, "   \t\n ", defaultProfileId)).toBeNull();
    expect(await iso.db.select().from(companies)).toEqual([]);
  });

  it("aísla empresas por profileId permitiendo el mismo normalizedName en perfiles distintos", async () => {
    const [other] = await iso.db
      .insert(profiles)
      .values({ name: "Secundario", isDefault: false })
      .returning();
    if (!other) throw new Error("perfil secundario no creado");

    const idA = await upsertCompany(iso.db, "ACME S.A.", defaultProfileId);
    const idB = await upsertCompany(iso.db, "acme sa", other.id);
    const idAAgain = await upsertCompany(iso.db, "acme sa", defaultProfileId);

    expect(idA).not.toBeNull();
    expect(idB).not.toBeNull();
    expect(idA).not.toBe(idB);
    expect(idAAgain).toBe(idA);

    const rows = await iso.db.select().from(companies);
    expect(rows).toHaveLength(2);
  });

  it("reactiva una empresa archivada por defecto al volver a usarse", async () => {
    const id = await upsertCompany(iso.db, "Globex", defaultProfileId);
    if (id === null) throw new Error("empresa no creada");
    const archivedAt = new Date("2026-01-01T00:00:00.000Z");
    await iso.db.update(companies).set({ archivedAt }).where(eq(companies.id, id));

    const reactivatedId = await upsertCompany(iso.db, "globex", defaultProfileId);
    expect(reactivatedId).toBe(id);

    const [row] = await iso.db.select().from(companies).where(eq(companies.id, id));
    expect(row?.archivedAt).toBeNull();
  });

  it("preserva archived_at cuando se solicita reactivate: false", async () => {
    const id = await upsertCompany(iso.db, "Initech", defaultProfileId);
    if (id === null) throw new Error("empresa no creada");
    const archivedAt = new Date("2026-02-01T12:00:00.000Z");
    await iso.db.update(companies).set({ archivedAt }).where(eq(companies.id, id));

    const keptId = await upsertCompany(iso.db, "INITECH", defaultProfileId, {
      reactivate: false,
    });
    expect(keptId).toBe(id);

    const [row] = await iso.db.select().from(companies).where(eq(companies.id, id));
    expect(row?.archivedAt?.toISOString()).toBe(archivedAt.toISOString());
  });
});
