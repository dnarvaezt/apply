import type { Profile, Vacancy } from "@apply/shared";
import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { companies, profiles, vacancies } from "#db";
import { createApplicationsRepository } from "../applications/repository.ts";
import { createCompaniesRepository } from "../companies/repository.ts";
import { createMetricsRepository } from "../metrics/repository.ts";
import { mountProfileMiddleware, PROFILE_HEADER } from "../profiles/middleware.ts";
import { createProfilesRepository } from "../profiles/repository.ts";
import { profilesRoutes } from "../profiles/routes.ts";
import { newVacancy } from "../test/fixtures.ts";
import { createIsolatedDb, type IsolatedDb } from "../test/test-db.ts";
import type { ImageStore } from "./image-store.ts";
import type { NewVacancy } from "./repository.ts";
import { createVacanciesRepository } from "./repository.ts";
import { vacancyRoutes } from "./routes.ts";

let iso: IsolatedDb;
let app: Hono;
let repo: ReturnType<typeof createVacanciesRepository>;
let profileA: number;
let profileB: number;

const unused = async (): Promise<never> => {
  throw new Error("frontera externa no usada en estas pruebas");
};
const imageStore: ImageStore = { save: unused, read: async () => null, remove: async () => {} };

beforeAll(async () => {
  iso = await createIsolatedDb();
  repo = createVacanciesRepository(iso.db);
  const profilesRepo = createProfilesRepository(iso.db);
  app = new Hono().basePath("/api");
  app.route("/", profilesRoutes({ repo: profilesRepo, initDir: async () => "" }));
  mountProfileMiddleware(app, profilesRepo);
  app.route(
    "/",
    vacancyRoutes({
      repo,
      imageStore,
      fetchText: unused,
      extract: unused,
      extractFromImage: unused,
      extractFromWeb: unused,
      retrieve: unused,
    }),
  );
});

afterAll(async () => {
  await iso.drop();
});

beforeEach(async () => {
  await iso.db.execute(
    sql`TRUNCATE application_events, vacancy_status_changes, vacancy_contacts, contacts, applications, match_reports, cvs, vacancies, companies RESTART IDENTITY CASCADE`,
  );
  await iso.db.delete(profiles).where(eq(profiles.isDefault, false));
  const defaultProfile = await createProfilesRepository(iso.db).getDefault();
  if (!defaultProfile) throw new Error("falta perfil default");
  profileA = Number(defaultProfile.id);
  const createdB = (await (
    await app.request("/api/profiles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Perfil B" }),
    })
  ).json()) as Profile;
  profileB = Number(createdB.id);
});

const callAs = (profileId: number, method: string, url: string, body?: unknown) =>
  app.request(`/api${url}`, {
    method,
    headers: {
      [PROFILE_HEADER]: String(profileId),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

async function listAs(profileId: number, query = ""): Promise<Vacancy[]> {
  const res = await callAs(profileId, "GET", `/vacancies${query}`);
  expect(res.status).toBe(200);
  return (await res.json()) as Vacancy[];
}

const titles = (items: Vacancy[]) => items.map((v) => v.title);

const DAY = 86_400_000;
const at = (day: number) => new Date(Date.UTC(2026, 10, 1) + day * DAY);

function seed(overrides: Partial<NewVacancy>, day: number, profileId = profileA) {
  return repo.create(newVacancy(overrides), profileId, at(day));
}

describe("GET /api/vacancies con filtros y orden (#110 AC-001)", () => {
  it("por defecto lista solo las activas, recientes primero", async () => {
    const old = await seed({ title: "Vieja" }, 1);
    await seed({ title: "Nueva" }, 2);
    const archived = await seed({ title: "Archivada" }, 3);
    await repo.archive(archived.id, profileA);

    expect(titles(await listAs(profileA))).toEqual(["Nueva", "Vieja"]);
    expect(titles(await listAs(profileA, "?archived=active"))).toEqual(["Nueva", "Vieja"]);
    expect(titles(await listAs(profileA, "?archived=archived"))).toEqual(["Archivada"]);
    expect(titles(await listAs(profileA, "?archived=all"))).toEqual([
      "Archivada",
      "Nueva",
      "Vieja",
    ]);
    expect(old.archivedAt).toBeNull();
  });

  it("ordena por antigüedad, empresa, título y estado del proceso", async () => {
    await seed({ title: "beta", company: "Zeta" }, 1);
    const offer = await seed({ title: "Alfa", company: "acme" }, 2);
    await seed({ title: "Gamma", company: "" }, 3);
    await iso.db.execute(sql`UPDATE vacancies SET status = 'offer' WHERE id = ${Number(offer.id)}`);

    expect(titles(await listAs(profileA, "?sort=recent"))).toEqual(["Gamma", "Alfa", "beta"]);
    expect(titles(await listAs(profileA, "?sort=oldest"))).toEqual(["beta", "Alfa", "Gamma"]);
    // Sin empresa va al final; el nombre se compara sin mayúsculas.
    expect(titles(await listAs(profileA, "?sort=company"))).toEqual(["Alfa", "beta", "Gamma"]);
    expect(titles(await listAs(profileA, "?sort=title"))).toEqual(["Alfa", "beta", "Gamma"]);
    // Orden del flujo (to_apply antes que offer); el empate cae a recientes primero.
    expect(titles(await listAs(profileA, "?sort=status"))).toEqual(["Gamma", "beta", "Alfa"]);
  });

  it("filtra por companyId dentro del perfil", async () => {
    const acme = await seed({ title: "ACME 1", company: "ACME" }, 1);
    await seed({ title: "Otra", company: "Nequi" }, 2);
    await seed({ title: "ACME B", company: "ACME" }, 3, profileB);

    expect(titles(await listAs(profileA, `?companyId=${acme.companyId}`))).toEqual(["ACME 1"]);
    // La empresa de A no existe en B: ninguna vacante.
    expect(await listAs(profileB, `?companyId=${acme.companyId}`)).toEqual([]);
  });

  it.each([
    ["?archived=borradas", "El parámetro archived debe ser active, archived o all"],
    ["?sort=newest", "El parámetro sort debe ser recent, oldest, company, title o status"],
    ["?companyId=abc", "El parámetro companyId debe ser un id válido"],
  ])("responde 400 ante %s", async (query, error) => {
    const res = await callAs(profileA, "GET", `/vacancies${query}`);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
  });
});

describe("archivar y restaurar vacantes (#110 AC-002, AC-003)", () => {
  it("archivar es idempotente y conserva la primera fecha", async () => {
    const created = await seed({ title: "Backend" }, 1);

    const first = await callAs(profileA, "POST", `/vacancies/${created.id}/archive`);
    expect(first.status).toBe(200);
    const archived = (await first.json()) as Vacancy;
    expect(archived).toEqual({ ...created, archivedAt: expect.any(String) });

    const again = await callAs(profileA, "POST", `/vacancies/${created.id}/archive`);
    expect(again.status).toBe(200);
    expect(((await again.json()) as Vacancy).archivedAt).toBe(archived.archivedAt);
  });

  it("la vacante archivada sigue accesible por id en su perfil y no en otro", async () => {
    const created = await seed({ title: "Backend" }, 1);
    await repo.archive(created.id, profileA);

    const own = await callAs(profileA, "GET", `/vacancies/${created.id}`);
    expect(own.status).toBe(200);
    expect(((await own.json()) as Vacancy).archivedAt).not.toBeNull();
    expect((await callAs(profileB, "GET", `/vacancies/${created.id}`)).status).toBe(404);
  });

  it("restaurar devuelve la vacante activa y es idempotente", async () => {
    const created = await seed({ title: "Backend", sourceUrl: "https://example.com/j/1" }, 1);
    await repo.archive(created.id, profileA);

    const res = await callAs(profileA, "POST", `/vacancies/${created.id}/unarchive`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(created);
    const again = await callAs(profileA, "POST", `/vacancies/${created.id}/unarchive`);
    expect(again.status).toBe(200);
    expect(titles(await listAs(profileA))).toEqual(["Backend"]);
  });

  it("restaurar responde 409 con existingVacancyId si otra activa ya usa la URL", async () => {
    const url = "https://example.com/j/1";
    const archived = await seed({ title: "Original", sourceUrl: url }, 1);
    await repo.archive(archived.id, profileA);
    const active = await seed({ title: "Reingresada", sourceUrl: url }, 2);

    const res = await callAs(profileA, "POST", `/vacancies/${archived.id}/unarchive`);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "Ya hay una vacante activa con la misma URL en este perfil",
      existingVacancyId: active.id,
    });
    // La transacción fallida no dejó cambios y la conexión sigue usable.
    expect((await repo.get(archived.id, profileA))?.archivedAt).not.toBeNull();
    expect(titles(await listAs(profileA))).toEqual(["Reingresada"]);
  });

  it.each(["archive", "unarchive"])(
    "%s responde 404 fuera del perfil o con id inexistente",
    async (action) => {
      const created = await seed({ title: "Backend" }, 1);
      for (const [profileId, id] of [
        [profileB, created.id],
        [profileA, "999"],
        [profileA, "abc"],
      ] as const) {
        const res = await callAs(profileId, "POST", `/vacancies/${id}/${action}`);
        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({ error: "Vacante no encontrada" });
      }
      expect((await repo.get(created.id, profileA))?.archivedAt).toBeNull();
    },
  );

  it("las postulaciones y las métricas conservan los datos de la vacante archivada", async () => {
    const apps = createApplicationsRepository(iso.db);
    const metrics = createMetricsRepository(iso.db);
    const created = await seed({ title: "Backend" }, 1);
    const application = await apps.create(
      { vacancyId: created.id, appliedAt: at(2).toISOString(), source: "manual" },
      profileA,
    );
    if (!application) throw new Error("sin postulación");
    const before = await metrics.tracking(profileA);

    await repo.archive(created.id, profileA);

    expect(await apps.list(profileA)).toEqual([application]);
    expect(await apps.get(application.id, profileA)).toEqual(application);
    expect((await apps.timeline(application.id, profileA))?.events).toHaveLength(1);
    expect(await metrics.tracking(profileA)).toEqual(before);
    expect(before.applications).toBe(1);
  });
});

describe("alta manual, update atómico, 409 por URL e importLegacy (#111 AC-001..AC-005)", () => {
  it("AC-001: POST /vacancies mode=manual crea con source=manual sin IA, companyId null si vacía y URL normalizada", async () => {
    const res = await callAs(profileA, "POST", "/vacancies", {
      mode: "manual",
      title: "Staff Backend",
      company: "  ",
      location: "Remoto",
      seniority: "Staff",
      salary: "USD 7k - 8k",
      modality: "remote",
      sourceUrl: "https://www.linkedin.com/jobs/search/?currentJobId=555777&trk=foo",
      summary: "Liderar arquitectura",
      language: "es",
    });
    expect(res.status).toBe(200);
    const created = (await res.json()) as Vacancy;
    expect(created).toMatchObject({
      title: "Staff Backend",
      company: "",
      companyId: null,
      location: "Remoto",
      seniority: "Staff",
      salary: "USD 7k - 8k",
      modality: "remote",
      sourceUrl: "https://www.linkedin.com/jobs/view/555777/",
      summary: "Liderar arquitectura",
      platform: "linkedin",
    });
    const [row] = await iso.db
      .select({ source: vacancies.source })
      .from(vacancies)
      .where(eq(vacancies.id, Number(created.id)));
    expect(row?.source).toBe("manual");

    const invalid = await callAs(profileA, "POST", "/vacancies", { mode: "manual", title: " " });
    expect(invalid.status).toBe(400);
  });

  it("AC-002, AC-003, AC-004: PATCH actualiza salary/modality/sourceUrl, es atómico y responde 409 en URL duplicada", async () => {
    const url = "https://www.linkedin.com/jobs/view/999111/";
    const first = await seed({ title: "Primera", sourceUrl: url }, 1);
    const second = await seed({ title: "Segunda", company: "ACME", sourceUrl: null }, 2);

    // Crear otra activa con la misma URL (en variante no canónica) en el mismo perfil -> 409
    const dupCreate = await callAs(profileA, "POST", "/vacancies", {
      mode: "manual",
      title: "Duplicada",
      sourceUrl: "https://www.linkedin.com/jobs/search/?currentJobId=999111",
    });
    expect(dupCreate.status).toBe(409);
    expect(await dupCreate.json()).toEqual({
      error: "Ya hay una vacante activa con la misma URL en este perfil",
      existingVacancyId: first.id,
    });

    // En otro perfil la misma URL sí se acepta
    const otherProfile = await callAs(profileB, "POST", "/vacancies", {
      mode: "manual",
      title: "En perfil B",
      sourceUrl: url,
    });
    expect(otherProfile.status).toBe(200);

    // PATCH con nueva empresa + URL conflictiva -> 409 y rollback atómico (no persiste empresa nueva)
    const dupPatch = await callAs(profileA, "PATCH", `/vacancies/${second.id}`, {
      company: "Empresa Fantasma Rollback",
      sourceUrl: url,
    });
    expect(dupPatch.status).toBe(409);
    expect(await dupPatch.json()).toEqual({
      error: "Ya hay una vacante activa con la misma URL en este perfil",
      existingVacancyId: first.id,
    });
    const ghostCompanies = await iso.db
      .select()
      .from(companies)
      .where(eq(companies.name, "Empresa Fantasma Rollback"));
    expect(ghostCompanies).toEqual([]);
    expect((await repo.get(second.id, profileA))?.company).toBe("ACME");

    // PATCH válido de salary, modality y sourceUrl (tras archivar first, la URL se libera)
    await repo.archive(first.id, profileA);
    const okPatch = await callAs(profileA, "PATCH", `/vacancies/${second.id}`, {
      salary: "USD 6k",
      modality: "hybrid",
      sourceUrl: "https://www.linkedin.com/jobs/search/?currentJobId=999111",
    });
    expect(okPatch.status).toBe(200);
    expect(await okPatch.json()).toMatchObject({
      salary: "USD 6k",
      modality: "hybrid",
      sourceUrl: url,
    });
  });

  it("AC-005: importLegacy no reactiva empresas archivadas y omite URLs duplicadas activas retornando skipped", async () => {
    const companiesRepo = createCompaniesRepository(iso.db);
    const createdCompany = await companiesRepo.create(
      { name: "LegacyCorp", sector: null, location: null, websiteUrl: null, notes: null },
      profileA,
    );
    if (createdCompany.status !== "ok") throw new Error("no se creó empresa");
    const archivedCompany = await companiesRepo.archive(createdCompany.company.id, profileA);
    expect(archivedCompany?.archivedAt).not.toBeNull();

    const imported = await repo.importLegacy(
      "legacy-1",
      newVacancy({
        title: "Legacy 1",
        company: "LegacyCorp",
        sourceUrl: "https://example.com/leg/1",
      }),
      at(1),
      profileA,
    );
    expect(imported).toBe("imported");
    const afterImport = await companiesRepo.getDetail(createdCompany.company.id, profileA);
    expect(afterImport?.archivedAt).toBe(archivedCompany?.archivedAt);

    // Segunda vacante legacy con distinto legacyId pero misma sourceUrl activa -> skipped sin lanzar
    const skipped = await repo.importLegacy(
      "legacy-2",
      newVacancy({
        title: "Legacy 2",
        company: "LegacyCorp",
        sourceUrl: "https://example.com/leg/1",
      }),
      at(2),
      profileA,
    );
    expect(skipped).toBe("skipped");
  });
});
