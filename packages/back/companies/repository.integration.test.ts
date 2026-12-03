import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { companies, profiles } from "#db";
import { createContactsRepository } from "../contacts/repository.ts";
import { resolveDefaultProfileId } from "../profiles/repository.ts";
import { newVacancy } from "../test/fixtures.ts";
import { createIsolatedDb, type IsolatedDb } from "../test/test-db.ts";
import { createVacanciesRepository } from "../vacancies/repository.ts";
import { createCompaniesRepository, upsertCompany } from "./repository.ts";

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

describe("createCompaniesRepository (#109)", () => {
  async function createOtherProfile(name = "Perfil B"): Promise<number> {
    const [other] = await iso.db.insert(profiles).values({ name, isDefault: false }).returning();
    if (!other) throw new Error("perfil secundario no creado");
    return other.id;
  }

  it("crea empresas aisladas por perfil y detecta colisiones 23505 (activas y archivadas)", async () => {
    const repo = createCompaniesRepository(iso.db);
    const otherProfileId = await createOtherProfile();

    const created = await repo.create(
      {
        name: "ACME S.A.",
        sector: "Fintech",
        location: "Bogotá",
        websiteUrl: "https://acme.example",
        notes: "Empresa prioritaria",
      },
      defaultProfileId,
    );
    expect(created.status).toBe("ok");
    if (created.status !== "ok") throw new Error("creación fallida");
    expect(created.company).toMatchObject({
      name: "ACME S.A.",
      sector: "Fintech",
      location: "Bogotá",
      websiteUrl: "https://acme.example",
      notes: "Empresa prioritaria",
      archivedAt: null,
    });

    // Colisión contra empresa activa en el mismo perfil
    const activeConflict = await repo.create(
      { name: "acme sa", sector: null, location: null, websiteUrl: null, notes: null },
      defaultProfileId,
    );
    expect(activeConflict).toEqual({
      status: "conflict",
      existingId: created.company.id,
      archived: false,
    });

    // Mismo nombre permitido en otro perfil
    const otherCreated = await repo.create(
      { name: "acme sa", sector: null, location: null, websiteUrl: null, notes: null },
      otherProfileId,
    );
    expect(otherCreated.status).toBe("ok");

    // Colisión contra empresa archivada en el mismo perfil
    const archived = await repo.archive(created.company.id, defaultProfileId);
    expect(archived?.archivedAt).not.toBeNull();
    const archivedConflict = await repo.create(
      { name: "Acmé S.A.", sector: null, location: null, websiteUrl: null, notes: null },
      defaultProfileId,
    );
    expect(archivedConflict).toEqual({
      status: "conflict",
      existingId: created.company.id,
      archived: true,
    });
  });

  it("lista empresas filtrando por perfil, archived y q, con conteos reales de vacantes y contactos", async () => {
    const repo = createCompaniesRepository(iso.db);
    const vacanciesRepo = createVacanciesRepository(iso.db);
    const contactsRepo = createContactsRepository(iso.db);
    const otherProfileId = await createOtherProfile();

    const acmeRes = await repo.create(
      {
        name: "ACME S.A.",
        sector: "Fintech",
        location: "Bogotá",
        websiteUrl: "https://acme.example",
        notes: null,
      },
      defaultProfileId,
    );
    const globexRes = await repo.create(
      {
        name: "Globex",
        sector: "Salud",
        location: "Medellín",
        websiteUrl: null,
        notes: null,
      },
      defaultProfileId,
    );
    if (acmeRes.status !== "ok" || globexRes.status !== "ok") throw new Error("setup");
    await repo.archive(globexRes.company.id, defaultProfileId);

    // Vacantes y contactos en perfil A
    const vac1 = await vacanciesRepo.create(
      newVacancy({ company: "ACME S.A.", title: "Backend" }),
      defaultProfileId,
    );
    await vacanciesRepo.create(
      newVacancy({ company: "acme sa", title: "Staff" }),
      defaultProfileId,
    );
    await contactsRepo.addToVacancy(vac1.id, { name: "Laura" }, defaultProfileId);

    // Empresa con mismo nombre y datos en perfil B: no deben contaminar los conteos de A
    const vacB = await vacanciesRepo.create(
      newVacancy({ company: "ACME S.A.", title: "Otra" }),
      otherProfileId,
    );
    await contactsRepo.addToVacancy(vacB.id, { name: "Carlos" }, otherProfileId);

    const active = await repo.list(defaultProfileId, { archived: "active", q: null });
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({
      id: acmeRes.company.id,
      name: "ACME S.A.",
      vacanciesCount: 2,
      contactsCount: 1,
    });

    const onlyArchived = await repo.list(defaultProfileId, { archived: "archived", q: null });
    expect(onlyArchived.map((c) => c.id)).toEqual([globexRes.company.id]);

    const all = await repo.list(defaultProfileId, { archived: "all", q: null });
    expect(all.map((c) => c.id)).toEqual([acmeRes.company.id, globexRes.company.id]);

    // Búsqueda por nombre, sector y ubicación
    expect(
      (await repo.list(defaultProfileId, { archived: "all", q: "fintech" })).map((c) => c.id),
    ).toEqual([acmeRes.company.id]);
    expect(
      (await repo.list(defaultProfileId, { archived: "all", q: "medellín" })).map((c) => c.id),
    ).toEqual([globexRes.company.id]);
    expect(
      (await repo.list(defaultProfileId, { archived: "all", q: "glob" })).map((c) => c.id),
    ).toEqual([globexRes.company.id]);
  });

  it("getDetail devuelve vacantes y contactos del mismo perfil y null fuera del perfil", async () => {
    const repo = createCompaniesRepository(iso.db);
    const vacanciesRepo = createVacanciesRepository(iso.db);
    const contactsRepo = createContactsRepository(iso.db);
    const otherProfileId = await createOtherProfile();

    const created = await repo.create(
      { name: "Initech", sector: "Software", location: "Remoto", websiteUrl: null, notes: "Notas" },
      defaultProfileId,
    );
    if (created.status !== "ok") throw new Error("setup");

    const vac = await vacanciesRepo.create(
      newVacancy({ company: "Initech", title: "Lead" }),
      defaultProfileId,
    );
    await contactsRepo.addToVacancy(
      vac.id,
      { name: "Ana", email: "ana@initech.example" },
      defaultProfileId,
    );
    await vacanciesRepo.create(
      newVacancy({ company: "Initech", title: "Otro perfil" }),
      otherProfileId,
    );

    const detail = await repo.getDetail(created.company.id, defaultProfileId);
    expect(detail).not.toBeNull();
    expect(detail?.vacancies.map((v) => v.title)).toEqual(["Lead"]);
    expect(detail?.contacts.map((c) => c.name)).toEqual(["Ana"]);

    expect(await repo.getDetail(created.company.id, otherProfileId)).toBeNull();
    expect(await repo.getDetail("no-num", defaultProfileId)).toBeNull();
    expect(await repo.getDetail("99999", defaultProfileId)).toBeNull();
  });

  it("update edita campos, permite renombrarse al mismo normalizedName, y devuelve 409/404", async () => {
    const repo = createCompaniesRepository(iso.db);
    const otherProfileId = await createOtherProfile();

    const a = await repo.create(
      { name: "ACME S.A.", sector: null, location: null, websiteUrl: null, notes: null },
      defaultProfileId,
    );
    const b = await repo.create(
      { name: "Globex", sector: null, location: null, websiteUrl: null, notes: null },
      defaultProfileId,
    );
    if (a.status !== "ok" || b.status !== "ok") throw new Error("setup");

    // Renombrarse cambiando solo mayúsculas/puntuación (mismo normalizedName) no colisiona
    const sameNorm = await repo.update(
      a.company.id,
      { name: "Acme SA", sector: "Tech", websiteUrl: "https://acme.example" },
      defaultProfileId,
    );
    expect(sameNorm.status).toBe("ok");
    if (sameNorm.status === "ok") {
      expect(sameNorm.company).toMatchObject({
        name: "Acme SA",
        sector: "Tech",
        websiteUrl: "https://acme.example",
      });
    }

    // Colisión con otra empresa activa
    const conflictActive = await repo.update(b.company.id, { name: "ACME S.A." }, defaultProfileId);
    expect(conflictActive).toEqual({
      status: "conflict",
      existingId: a.company.id,
      archived: false,
    });

    // Colisión con otra empresa archivada
    await repo.archive(a.company.id, defaultProfileId);
    const conflictArchived = await repo.update(b.company.id, { name: "acme sa" }, defaultProfileId);
    expect(conflictArchived).toEqual({
      status: "conflict",
      existingId: a.company.id,
      archived: true,
    });

    // Cross-profile devuelve not_found sin tocar nada
    expect(await repo.update(b.company.id, { name: "Hack" }, otherProfileId)).toEqual({
      status: "not_found",
    });
  });

  it("archive y unarchive son idempotentes dentro del perfil y devuelven null fuera del perfil", async () => {
    const repo = createCompaniesRepository(iso.db);
    const otherProfileId = await createOtherProfile();

    const created = await repo.create(
      { name: "Umbrella", sector: null, location: null, websiteUrl: null, notes: null },
      defaultProfileId,
    );
    if (created.status !== "ok") throw new Error("setup");

    expect(await repo.archive(created.company.id, otherProfileId)).toBeNull();
    expect(await repo.unarchive(created.company.id, otherProfileId)).toBeNull();

    const firstArchive = await repo.archive(created.company.id, defaultProfileId);
    expect(firstArchive?.archivedAt).not.toBeNull();

    const secondArchive = await repo.archive(created.company.id, defaultProfileId);
    expect(secondArchive?.archivedAt).toBe(firstArchive?.archivedAt);

    const firstUnarchive = await repo.unarchive(created.company.id, defaultProfileId);
    expect(firstUnarchive?.archivedAt).toBeNull();

    const secondUnarchive = await repo.unarchive(created.company.id, defaultProfileId);
    expect(secondUnarchive?.archivedAt).toBeNull();
  });
});
