import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { companies, vacancies } from "#db";
import { createCvsRepository } from "../cvs/repository.ts";
import { resolveDefaultProfileId } from "../profiles/repository.ts";
import { newVacancy } from "../test/fixtures.ts";
import { createIsolatedDb, type IsolatedDb } from "../test/test-db.ts";
import { createVacanciesRepository } from "./repository.ts";

let iso: IsolatedDb;
let repo: ReturnType<typeof createVacanciesRepository>;
let profileId: number;

beforeAll(async () => {
  iso = await createIsolatedDb();
  profileId = await resolveDefaultProfileId(iso.db);
  repo = createVacanciesRepository(iso.db);
});

afterAll(async () => {
  await iso.drop();
});

beforeEach(async () => {
  await iso.db.execute(
    sql`TRUNCATE match_reports, cvs, vacancies, companies RESTART IDENTITY CASCADE`,
  );
});

describe("repositorio de vacantes (AC-001)", () => {
  it("crea y lee una vacante con el contrato JSON intacto", async () => {
    const input = newVacancy({
      sourceUrl: "https://example.com/job/1",
      location: null,
      seniority: null,
    });
    const created = await repo.create(input, profileId);

    expect(created.id).toBe("1");
    expect(typeof created.id).toBe("string");
    expect(new Date(created.createdAt).toISOString()).toBe(created.createdAt);
    const { id: _id, createdAt: _createdAt, ...rest } = created;
    // #80: una vacante nueva empieza en "Por postular".
    expect(rest).toEqual({
      ...input,
      companyId: "1",
      salary: null,
      modality: null,
      archivedAt: null,
      status: "to_apply",
      discardReason: null,
    });
    expect(await repo.get(created.id, profileId)).toEqual(created);
  });

  it("guarda una vacante creada desde una imagen con source image y sourceUrl null (REQ-004)", async () => {
    const created = await repo.create(newVacancy({ sourceUrl: null, fromImage: true }), profileId);
    expect(created.sourceUrl).toBeNull();
    expect(created).not.toHaveProperty("fromImage");
    const [row] = await iso.db.select().from(vacancies);
    expect(row?.source).toBe("image");
  });

  it("guarda una vacante pegada como texto con sourceUrl null", async () => {
    const created = await repo.create(newVacancy({ sourceUrl: null }), profileId);
    expect(created.sourceUrl).toBeNull();
    const [row] = await iso.db.select().from(vacancies);
    expect(row?.source).toBe("text");
  });

  it("marca la fuente 'url' cuando hay sourceUrl", async () => {
    await repo.create(newVacancy({ sourceUrl: "https://example.com/x" }), profileId);
    const [row] = await iso.db.select().from(vacancies);
    expect(row?.source).toBe("url");
  });

  it("lista de la más nueva a la más antigua", async () => {
    const a = await repo.create(newVacancy({ title: "A" }), profileId);
    const b = await repo.create(newVacancy({ title: "B" }), profileId);
    const c = await repo.create(newVacancy({ title: "C" }), profileId);
    expect((await repo.list(profileId)).map((v) => v.id)).toEqual([c.id, b.id, a.id]);
  });

  it("devuelve lista vacía y null cuando no hay datos", async () => {
    expect(await repo.list(profileId)).toEqual([]);
    expect(await repo.get("1", profileId)).toBeNull();
    expect(await repo.get("no-es-un-id", profileId)).toBeNull();
  });

  it("borra la vacante y borrar de nuevo no falla", async () => {
    const created = await repo.create(newVacancy(), profileId);
    expect(await repo.remove(created.id, profileId)).toBe(true);
    expect(await repo.get(created.id, profileId)).toBeNull();
    expect(await repo.remove(created.id, profileId)).toBe(false);
    expect(await repo.remove("no-es-un-id", profileId)).toBe(false);
  });
});

describe("poster, fecha y plataforma (REQ-001..007)", () => {
  it("guarda y lee poster, fecha con precisión y plataforma", async () => {
    const input = newVacancy({
      platform: "linkedin",
      posterName: "Laura Gómez",
      posterTitle: "Technical Recruiter",
      posterProfileUrl: "https://www.linkedin.com/in/laura",
      postedAt: "2026-03-12T12:00:00.000Z",
      postedAtPrecision: "relative",
    });
    const created = await repo.create(input, profileId);
    const { id: _id, createdAt: _createdAt, ...rest } = created;
    // #80: una vacante nueva empieza en "Por postular".
    expect(rest).toEqual({
      ...input,
      companyId: "1",
      salary: null,
      modality: null,
      archivedAt: null,
      status: "to_apply",
      discardReason: null,
    });
    const [platform] = await iso.db.execute(
      sql`SELECT p.slug FROM vacancies v JOIN platforms p ON p.id = v.platform_id`,
    );
    expect(platform?.slug).toBe("linkedin");
  });

  it("usa la fecha de creación indicada", async () => {
    const createdAt = new Date("2026-03-15T12:00:00.000Z");
    const created = await repo.create(newVacancy(), profileId, createdAt);
    expect(created.createdAt).toBe(createdAt.toISOString());
  });

  it("falla si la plataforma no existe en la tabla platforms", async () => {
    await expect(repo.create(newVacancy({ platform: "inexistente" }), profileId)).rejects.toThrow(
      "Falta la plataforma 'inexistente'",
    );
  });

  it("update cambia solo los campos enviados; la fecha manual es exacta", async () => {
    const created = await repo.create(
      newVacancy({
        posterName: "Extraída",
        posterTitle: "Recruiter",
        postedAt: "2026-03-12T12:00:00.000Z",
        postedAtPrecision: "relative",
      }),
      profileId,
    );
    const updated = await repo.update(
      created.id,
      {
        posterName: "Corregida",
        postedAt: new Date("2026-03-01T00:00:00.000Z"),
      },
      profileId,
    );
    expect(updated).toMatchObject({
      posterName: "Corregida",
      posterTitle: "Recruiter",
      postedAt: "2026-03-01T00:00:00.000Z",
      postedAtPrecision: "exact",
    });
    expect(await repo.get(created.id, profileId)).toEqual(updated);
  });

  it("update con postedAt null limpia la fecha a unknown", async () => {
    const created = await repo.create(
      newVacancy({ postedAt: "2026-03-01T00:00:00.000Z", postedAtPrecision: "exact" }),
      profileId,
    );
    expect(await repo.update(created.id, { postedAt: null }, profileId)).toMatchObject({
      postedAt: null,
      postedAtPrecision: "unknown",
    });
  });

  it("update cambia título, ubicación, seniority, resumen y empresa normalizada (#73)", async () => {
    const created = await repo.create(newVacancy({ company: "ACME S.A." }), profileId);
    const updated = await repo.update(
      created.id,
      {
        title: "Arquitecta Frontend",
        company: "Nequi",
        location: null,
        seniority: "Lead",
        summary: "Nuevo resumen",
      },
      profileId,
    );
    expect(updated).toMatchObject({
      title: "Arquitecta Frontend",
      company: "Nequi",
      location: null,
      seniority: "Lead",
      summary: "Nuevo resumen",
      mustHave: created.mustHave,
    });
    expect(await repo.get(created.id, profileId)).toEqual(updated);
    const other = await repo.create(newVacancy({ company: "nequi" }), profileId);
    expect(other.company).toBe("Nequi");
  });

  it("update sin campos devuelve la vacante intacta; id inexistente devuelve null", async () => {
    const created = await repo.create(newVacancy(), profileId);
    expect(await repo.update(created.id, {}, profileId)).toEqual(created);
    expect(await repo.update("999", { posterName: "x" }, profileId)).toBeNull();
    expect(await repo.update("no-es-un-id", { posterName: "x" }, profileId)).toBeNull();
  });
});

describe("empresas normalizadas (AC-002 / REQ-003)", () => {
  it("dos vacantes de 'ACME S.A.' y 'acme sa' comparten una fila en companies", async () => {
    const first = await repo.create(newVacancy({ company: "ACME S.A." }), profileId);
    const second = await repo.create(newVacancy({ company: "acme sa" }), profileId);

    const rows = await iso.db.select().from(companies);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.normalizedName).toBe("acme sa");
    const linked = await iso.db.select({ companyId: vacancies.companyId }).from(vacancies);
    expect(new Set(linked.map((r) => r.companyId)).size).toBe(1);
    expect(first.company).toBe("ACME S.A.");
    expect(second.company).toBe("ACME S.A.");
  });

  it("empresas distintas crean filas distintas", async () => {
    await repo.create(newVacancy({ company: "Acme" }), profileId);
    await repo.create(newVacancy({ company: "Globex" }), profileId);
    expect(await iso.db.select().from(companies)).toHaveLength(2);
  });

  it("creaciones concurrentes de la misma empresa no la duplican", async () => {
    await Promise.all(
      ["Acme", "ACME", "acme.", "Ácme"].map((company) =>
        repo.create(newVacancy({ company }), profileId),
      ),
    );
    expect(await iso.db.select().from(companies)).toHaveLength(1);
  });

  it("crear vacante sin empresa deja companyId en null sin insertar empresa fantasma (#107 AC-007)", async () => {
    const created = await repo.create(
      newVacancy({ company: "   ", salary: "USD 4500", modality: "hybrid" }),
      profileId,
    );
    expect(created.companyId).toBeNull();
    expect(created.company).toBe("");
    expect(created.salary).toBe("USD 4500");
    expect(created.modality).toBe("hybrid");
    expect(created.archivedAt).toBeNull();
    expect(await iso.db.select().from(companies)).toEqual([]);
  });
});

describe("borrar una vacante no deja filas huérfanas (REQ-006)", () => {
  it("los CVs de la vacante sobreviven con vacancyId null", async () => {
    const cvs = createCvsRepository(iso.db);
    const vacancy = await repo.create(newVacancy(), profileId);
    const cv = await cvs.create(
      {
        vacancyId: vacancy.id,
        title: "CV",
        markdown: "# Yo",
        language: "es",
      },
      profileId,
    );

    await repo.remove(vacancy.id, profileId);

    expect((await cvs.get(cv.id, profileId))?.vacancyId).toBeNull();
    const dangling = await iso.db.execute(
      sql`SELECT count(*)::int AS n FROM cvs c WHERE c.vacancy_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM vacancies v WHERE v.id = c.vacancy_id)`,
    );
    expect(dangling[0]?.n).toBe(0);
  });
});
