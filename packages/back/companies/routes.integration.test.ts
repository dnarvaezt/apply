import type { Company, CompanyDetail, CompanyWithCounts, Profile } from "@apply/shared";
import { DISCARD_REASONS, VACANCY_MODALITIES, VACANCY_STATUSES } from "@apply/shared";
import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { profiles } from "#db";
import { createContactsRepository } from "../contacts/repository.ts";
import { mountProfileMiddleware, PROFILE_COOKIE, PROFILE_HEADER } from "../profiles/middleware.ts";
import { createProfilesRepository } from "../profiles/repository.ts";
import { profilesRoutes } from "../profiles/routes.ts";
import { newVacancy } from "../test/fixtures.ts";
import { createIsolatedDb, type IsolatedDb } from "../test/test-db.ts";
import { createVacanciesRepository } from "../vacancies/repository.ts";
import { createCompaniesRepository } from "./repository.ts";
import { companyRoutes } from "./routes.ts";

const companyShape = {
  id: z.string(),
  name: z.string(),
  websiteUrl: z.string().nullable(),
  sector: z.string().nullable(),
  location: z.string().nullable(),
  notes: z.string().nullable(),
  archivedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
};

const companySchema: z.ZodType<Company> = z.strictObject(companyShape);
const companyWithCountsSchema: z.ZodType<CompanyWithCounts> = z.strictObject({
  ...companyShape,
  vacanciesCount: z.number().int().nonnegative(),
  contactsCount: z.number().int().nonnegative(),
});

const vacancySchema = z.strictObject({
  id: z.string(),
  createdAt: z.iso.datetime(),
  sourceUrl: z.string().nullable(),
  rawText: z.string(),
  title: z.string(),
  companyId: z.string().nullable(),
  company: z.string(),
  location: z.string().nullable(),
  seniority: z.string().nullable(),
  salary: z.string().nullable(),
  modality: z.enum(VACANCY_MODALITIES).nullable(),
  language: z.enum(["es", "en"]),
  summary: z.string(),
  mustHave: z.array(z.string()),
  niceToHave: z.array(z.string()),
  responsibilities: z.array(z.string()),
  keywords: z.array(z.string()),
  platform: z.string(),
  posterName: z.string().nullable(),
  posterTitle: z.string().nullable(),
  posterProfileUrl: z.string().nullable(),
  postedAt: z.iso.datetime().nullable(),
  postedAtPrecision: z.enum(["exact", "relative", "unknown"]),
  status: z.enum(VACANCY_STATUSES),
  discardReason: z.enum(DISCARD_REASONS).nullable(),
  archivedAt: z.iso.datetime().nullable(),
});

const contactSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  title: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  profileUrl: z.string().nullable(),
  notes: z.string().nullable(),
  company: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

const companyDetailSchema: z.ZodType<CompanyDetail> = z.strictObject({
  ...companyShape,
  vacancies: z.array(vacancySchema),
  contacts: z.array(contactSchema),
});

let iso: IsolatedDb;
let app: Hono;
let vacanciesRepo: ReturnType<typeof createVacanciesRepository>;
let contactsRepo: ReturnType<typeof createContactsRepository>;
let profileA: number;
let profileB: number;

beforeAll(async () => {
  iso = await createIsolatedDb();
  vacanciesRepo = createVacanciesRepository(iso.db);
  contactsRepo = createContactsRepository(iso.db);
  const profilesRepo = createProfilesRepository(iso.db);
  const companiesRepo = createCompaniesRepository(iso.db);

  app = new Hono().basePath("/api");
  app.route("/", profilesRoutes({ repo: profilesRepo, initDir: async () => "" }));
  mountProfileMiddleware(app, profilesRepo);
  app.route("/", companyRoutes({ repo: companiesRepo }));
});

afterAll(async () => {
  await iso.drop();
});

beforeEach(async () => {
  await iso.db.execute(
    sql`TRUNCATE application_events, vacancy_status_changes, vacancy_contacts, contacts, applications, match_reports, cvs, vacancies, companies RESTART IDENTITY CASCADE`,
  );
  await iso.db.delete(profiles).where(eq(profiles.isDefault, false));

  const profilesRepo = createProfilesRepository(iso.db);
  const defaultProfile = await profilesRepo.getDefault();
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

const callAs = (
  profileId: number,
  method: string,
  url: string,
  body?: unknown,
  useCookie = false,
) =>
  app.request(`/api${url}`, {
    method,
    headers: {
      ...(useCookie
        ? { Cookie: `${PROFILE_COOKIE}=${profileId}` }
        : { [PROFILE_HEADER]: String(profileId) }),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

async function createCompanyAs(profileId: number, body: Record<string, unknown>): Promise<Company> {
  const res = await callAs(profileId, "POST", "/companies", body);
  expect(res.status).toBe(201);
  return companySchema.parse(await res.json());
}

describe("AC-001 (REQ-001): aislamiento cross-profile con header y cookie", () => {
  it.each([
    ["X-Profile-Id", false],
    ["Cookie apply_profile_id", true],
  ])(
    "con %s apuntando a perfil B, GET/PATCH/archive/unarchive sobre empresa de A devuelven 404",
    async (_label, useCookie) => {
      const companyA = await createCompanyAs(profileA, {
        name: "ACME S.A.",
        sector: "Fintech",
        notes: "Original",
      });

      expect(
        (await callAs(profileB, "GET", `/companies/${companyA.id}`, undefined, useCookie)).status,
      ).toBe(404);
      expect(
        (
          await callAs(
            profileB,
            "PATCH",
            `/companies/${companyA.id}`,
            { name: "Hackeada" },
            useCookie,
          )
        ).status,
      ).toBe(404);
      expect(
        (await callAs(profileB, "POST", `/companies/${companyA.id}/archive`, undefined, useCookie))
          .status,
      ).toBe(404);
      expect(
        (
          await callAs(
            profileB,
            "POST",
            `/companies/${companyA.id}/unarchive`,
            undefined,
            useCookie,
          )
        ).status,
      ).toBe(404);

      // Perfil A conserva los datos intactos
      const detailA = await callAs(profileA, "GET", `/companies/${companyA.id}`);
      expect(detailA.status).toBe(200);
      expect(companyDetailSchema.parse(await detailA.json())).toMatchObject({
        id: companyA.id,
        name: "ACME S.A.",
        sector: "Fintech",
        notes: "Original",
        archivedAt: null,
      });
    },
  );

  it("rechaza perfil inválido con 400 e inexistente con 404 en /api/companies*", async () => {
    const bad = await app.request("/api/companies", { headers: { [PROFILE_HEADER]: "abc" } });
    expect(bad.status).toBe(400);

    const missing = await app.request("/api/companies", { headers: { [PROFILE_HEADER]: "99999" } });
    expect(missing.status).toBe(404);
  });
});

describe("AC-002 (REQ-002): listado con filtros archived, búsqueda q y conteos reales", () => {
  it("filtra activas por defecto, soporta archived=archived y archived=all, rechaza inválido con 400, filtra por q y cuenta relaciones del perfil", async () => {
    const acme = await createCompanyAs(profileA, {
      name: "ACME S.A.",
      sector: "Fintech",
      location: "Bogotá",
    });
    const globex = await createCompanyAs(profileA, {
      name: "Globex Corp",
      sector: "Healthtech",
      location: "Medellín",
    });
    await callAs(profileA, "POST", `/companies/${globex.id}/archive`);

    // Vacantes y contactos en perfil A
    const vac1 = await vacanciesRepo.create(
      newVacancy({ company: "ACME S.A.", title: "Backend" }),
      profileA,
    );
    await vacanciesRepo.create(newVacancy({ company: "acme sa", title: "Frontend" }), profileA);
    await contactsRepo.addToVacancy(vac1.id, { name: "Laura Gómez" }, profileA);

    // Misma empresa y datos en perfil B (no deben aparecer ni sumarse en perfil A)
    const vacB = await vacanciesRepo.create(
      newVacancy({ company: "ACME S.A.", title: "Otra" }),
      profileB,
    );
    await contactsRepo.addToVacancy(vacB.id, { name: "Pedro" }, profileB);

    // Por defecto solo activas
    const defaultRes = await callAs(profileA, "GET", "/companies");
    expect(defaultRes.status).toBe(200);
    const defaultList = z.array(companyWithCountsSchema).parse(await defaultRes.json());
    expect(defaultList).toHaveLength(1);
    expect(defaultList[0]).toMatchObject({
      id: acme.id,
      name: "ACME S.A.",
      vacanciesCount: 2,
      contactsCount: 1,
    });

    // archived=archived
    const archivedRes = await callAs(profileA, "GET", "/companies?archived=archived");
    expect(archivedRes.status).toBe(200);
    const archivedList = z.array(companyWithCountsSchema).parse(await archivedRes.json());
    expect(archivedList.map((c) => c.id)).toEqual([globex.id]);

    // archived=all
    const allRes = await callAs(profileA, "GET", "/companies?archived=all");
    expect(allRes.status).toBe(200);
    const allList = z.array(companyWithCountsSchema).parse(await allRes.json());
    expect(allList.map((c) => c.id)).toEqual([acme.id, globex.id]);

    // q filtra por nombre, sector y ubicación
    const bySector = await callAs(profileA, "GET", "/companies?archived=all&q=health");
    expect(bySector.status).toBe(200);
    expect(
      z
        .array(companyWithCountsSchema)
        .parse(await bySector.json())
        .map((c) => c.id),
    ).toEqual([globex.id]);

    const byLocation = await callAs(profileA, "GET", "/companies?archived=all&q=Bogot%C3%A1");
    expect(byLocation.status).toBe(200);
    expect(
      z
        .array(companyWithCountsSchema)
        .parse(await byLocation.json())
        .map((c) => c.id),
    ).toEqual([acme.id]);

    // Comodines SQL (% / _) se escapan literalmente en q
    const wildcard = await callAs(profileA, "GET", "/companies?archived=all&q=%25");
    expect(wildcard.status).toBe(200);
    expect(await wildcard.json()).toEqual([]);

    // archived inválido -> 400
    const badFilter = await callAs(profileA, "GET", "/companies?archived=invalid");
    expect(badFilter.status).toBe(400);
    expect(await badFilter.json()).toEqual({ error: expect.any(String) });
  });
});

describe("AC-003 (REQ-003): creación, validación 400 y colisiones 409", () => {
  it("crea empresa con metadatos completos, permite mismo nombre en otro perfil y responde 409 en colisión activa o archivada", async () => {
    const created = await createCompanyAs(profileA, {
      name: "  ACME S.A. ",
      sector: " Fintech ",
      location: " Remoto ",
      websiteUrl: " https://acme.example ",
      notes: " Prioridad alta ",
    });
    expect(created).toMatchObject({
      name: "ACME S.A.",
      sector: "Fintech",
      location: "Remoto",
      websiteUrl: "https://acme.example",
      notes: "Prioridad alta",
      archivedAt: null,
    });

    // Colisión con empresa activa -> 409 con { error, existingId, archived: false }
    const dupActive = await callAs(profileA, "POST", "/companies", { name: "acme sa" });
    expect(dupActive.status).toBe(409);
    expect(await dupActive.json()).toEqual({
      error: expect.any(String),
      existingId: created.id,
      archived: false,
    });

    // Mismo nombre en perfil B -> 201
    const createdB = await createCompanyAs(profileB, { name: "acme sa" });
    expect(createdB.id).not.toBe(created.id);

    // Archivar en perfil A y volver a intentar crear equivalente -> 409 con archived: true
    await callAs(profileA, "POST", `/companies/${created.id}/archive`);
    const dupArchived = await callAs(profileA, "POST", "/companies", { name: "Acmé S.A." });
    expect(dupArchived.status).toBe(409);
    expect(await dupArchived.json()).toEqual({
      error: expect.any(String),
      existingId: created.id,
      archived: true,
    });
  });

  it.each([
    [{}],
    [{ name: "" }],
    [{ name: "   " }],
    [{ name: "Acme", websiteUrl: "javascript:alert(1)" }],
    [{ name: "Acme", websiteUrl: "ftp://acme.example" }],
    [{ name: "Acme", websiteUrl: "no-es-url" }],
  ])("rechaza cuerpo inválido con 400: %j", async (body) => {
    const res = await callAs(profileA, "POST", "/companies", body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: expect.any(String) });
  });
});

describe("AC-004 (REQ-004): detalle de empresa con vacantes y contactos del mismo perfil", () => {
  it("retorna metadatos, vacantes y contactos del perfil y 404 si no existe o id inválido", async () => {
    const company = await createCompanyAs(profileA, {
      name: "Initech",
      sector: "SaaS",
      location: "Remoto",
      websiteUrl: "https://initech.example",
      notes: "Buen equipo",
    });

    const vac = await vacanciesRepo.create(
      newVacancy({ company: "Initech", title: "Staff Engineer" }),
      profileA,
    );
    await contactsRepo.addToVacancy(
      vac.id,
      { name: "Ana Pérez", title: "Recruiter", email: "ana@initech.example" },
      profileA,
    );

    // Vacante y contacto con mismo nombre de empresa en perfil B no aparecen en el detalle de A
    const vacB = await vacanciesRepo.create(
      newVacancy({ company: "Initech", title: "Vacante B" }),
      profileB,
    );
    await contactsRepo.addToVacancy(vacB.id, { name: "Intruso B" }, profileB);

    const res = await callAs(profileA, "GET", `/companies/${company.id}`);
    expect(res.status).toBe(200);
    const detail = companyDetailSchema.parse(await res.json());
    expect(detail).toMatchObject({
      id: company.id,
      name: "Initech",
      sector: "SaaS",
      location: "Remoto",
      websiteUrl: "https://initech.example",
      notes: "Buen equipo",
    });
    expect(detail.vacancies.map((v) => v.title)).toEqual(["Staff Engineer"]);
    expect(detail.contacts.map((c) => c.name)).toEqual(["Ana Pérez"]);

    expect((await callAs(profileA, "GET", "/companies/99999")).status).toBe(404);
    expect((await callAs(profileA, "GET", "/companies/no-num")).status).toBe(404);
  });
});

describe("AC-005 (REQ-005): PATCH /api/companies/:id", () => {
  it("persiste cambios válidos, limpia opcionales, rechaza inválidos con 400, devuelve 404 y 409 en colisión", async () => {
    const acme = await createCompanyAs(profileA, {
      name: "ACME S.A.",
      sector: "Fintech",
      location: "Bogotá",
      websiteUrl: "https://acme.example",
      notes: "Nota 1",
    });
    const globex = await createCompanyAs(profileA, { name: "Globex" });

    // Edición válida de todos los campos
    const patched = await callAs(profileA, "PATCH", `/companies/${acme.id}`, {
      name: "Acme Latam",
      sector: "Pagos",
      location: "",
      websiteUrl: "https://latam.acme.example",
      notes: null,
    });
    expect(patched.status).toBe(200);
    expect(companySchema.parse(await patched.json())).toMatchObject({
      id: acme.id,
      name: "Acme Latam",
      sector: "Pagos",
      location: null,
      websiteUrl: "https://latam.acme.example",
      notes: null,
    });

    // Entradas inválidas -> 400
    expect((await callAs(profileA, "PATCH", `/companies/${acme.id}`, { name: "   " })).status).toBe(
      400,
    );
    expect(
      (
        await callAs(profileA, "PATCH", `/companies/${acme.id}`, {
          websiteUrl: "javascript:alert(1)",
        })
      ).status,
    ).toBe(400);

    // Id inexistente o inválido -> 404
    expect((await callAs(profileA, "PATCH", "/companies/99999", { name: "Otra" })).status).toBe(
      404,
    );
    expect((await callAs(profileA, "PATCH", "/companies/no-num", { name: "Otra" })).status).toBe(
      404,
    );

    // PATCH vacío {} sobre empresa propia devuelve 200 sin modificar; sobre ajena devuelve 404
    const noop = await callAs(profileA, "PATCH", `/companies/${acme.id}`, {});
    expect(noop.status).toBe(200);
    expect(companySchema.parse(await noop.json()).name).toBe("Acme Latam");
    expect((await callAs(profileB, "PATCH", `/companies/${acme.id}`, {})).status).toBe(404);

    // JSON malformado -> 400
    const badJson = await app.request(`/api/companies/${acme.id}`, {
      method: "PATCH",
      headers: { [PROFILE_HEADER]: String(profileA), "Content-Type": "application/json" },
      body: "{bad",
    });
    expect(badJson.status).toBe(400);

    // Colisión con empresa activa -> 409
    const conflictActive = await callAs(profileA, "PATCH", `/companies/${globex.id}`, {
      name: "acme latam",
    });
    expect(conflictActive.status).toBe(409);
    expect(await conflictActive.json()).toEqual({
      error: expect.any(String),
      existingId: acme.id,
      archived: false,
    });

    // Colisión con empresa archivada -> 409 con archived: true
    await callAs(profileA, "POST", `/companies/${acme.id}/archive`);
    const conflictArchived = await callAs(profileA, "PATCH", `/companies/${globex.id}`, {
      name: "ACME LATAM",
    });
    expect(conflictArchived.status).toBe(409);
    expect(await conflictArchived.json()).toEqual({
      error: expect.any(String),
      existingId: acme.id,
      archived: true,
    });
  });
});

describe("AC-006 (REQ-006): archive/unarchive idempotentes y ausencia de DELETE", () => {
  it("archive y unarchive son idempotentes y DELETE /api/companies/:id no existe (404)", async () => {
    const company = await createCompanyAs(profileA, { name: "Umbrella" });

    const a1 = await callAs(profileA, "POST", `/companies/${company.id}/archive`);
    expect(a1.status).toBe(200);
    const archived1 = companySchema.parse(await a1.json());
    expect(archived1.archivedAt).not.toBeNull();

    const a2 = await callAs(profileA, "POST", `/companies/${company.id}/archive`);
    expect(a2.status).toBe(200);
    const archived2 = companySchema.parse(await a2.json());
    expect(archived2.archivedAt).toBe(archived1.archivedAt);

    const u1 = await callAs(profileA, "POST", `/companies/${company.id}/unarchive`);
    expect(u1.status).toBe(200);
    expect(companySchema.parse(await u1.json()).archivedAt).toBeNull();

    const u2 = await callAs(profileA, "POST", `/companies/${company.id}/unarchive`);
    expect(u2.status).toBe(200);
    expect(companySchema.parse(await u2.json()).archivedAt).toBeNull();

    // DELETE no existe en el router de empresas
    const del = await callAs(profileA, "DELETE", `/companies/${company.id}`);
    expect(del.status).toBe(404);

    // Empresa sigue existiendo
    expect((await callAs(profileA, "GET", `/companies/${company.id}`)).status).toBe(200);
  });
});
