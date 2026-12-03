import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type {
  Channel,
  DeleteProfileResponse,
  IndexStatus,
  Profile,
  ProfileFile,
  ProfileOrder,
  ProfileSummary,
} from "@apply/shared";
import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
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
} from "#db";
import { channelRoutes } from "../applications/channel-routes.ts";
import { createApplicationsRepository } from "../applications/repository.ts";
import { applicationRoutes } from "../applications/routes.ts";
import { gmailRoutes } from "../gmail/routes.ts";
import { gmailSyncRoutes } from "../gmail/sync-routes.ts";
import { healthRoutes } from "../health/routes.ts";
import { profileRoutes } from "../profile/routes.ts";
import { quizRoutes } from "../quiz/routes.ts";
import { QuizSession } from "../quiz/session.ts";
import { createRagIndex } from "../rag/index.ts";
import { indexRoutes } from "../rag/routes.ts";
import { ensureProfileDir, listFiles, profileDir } from "../storage.ts";
import { PROFILE_TEMPLATES } from "../templates.ts";
import { createIsolatedDb, type IsolatedDb } from "../test/test-db.ts";
import { createImageStore, type ImageStore } from "../vacancies/image-store.ts";
import { mountProfileMiddleware, PROFILE_COOKIE, PROFILE_HEADER } from "./middleware.ts";
import { createProfilesRepository } from "./repository.ts";
import { profilesRoutes } from "./routes.ts";

const profileSchema: z.ZodType<Profile> = z.strictObject({
  id: z.string(),
  name: z.string(),
  isDefault: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const profileSummarySchema: z.ZodType<ProfileSummary> = z.strictObject({
  id: z.string(),
  name: z.string(),
  isDefault: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  vacanciesCount: z.number().int().nonnegative(),
  cvsCount: z.number().int().nonnegative(),
  contactsCount: z.number().int().nonnegative(),
  companiesCount: z.number().int().nonnegative(),
  profileFilesCount: z.number().int().nonnegative(),
});

const deleteProfileSchema: z.ZodType<DeleteProfileResponse> = z.strictObject({
  deletedId: z.string(),
  fallbackProfileId: z.string(),
  promotedDefaultId: z.string().nullable(),
});

let iso: IsolatedDb;
let platformId: number;
let dataDir: string;
let legacyDir: string;
let defaultProfileId: number;
let app: Hono;
let quizSession: QuizSession;
let imageStore: ImageStore;
let evictedProfileIds: number[];
let removeVacancyImageSpy: ReturnType<typeof vi.fn<(vacancyId: string) => Promise<void>>>;
let removeProfileDirSpy: ReturnType<typeof vi.fn<(profileId: string) => Promise<void>>>;

function fakeEmbed(texts: string[]): Promise<number[][]> {
  return Promise.resolve(
    texts.map((t) => {
      const vec = new Array<number>(384).fill(0);
      vec[0] = 1;
      vec[1] = t.length % 10;
      return vec;
    }),
  );
}

beforeAll(async () => {
  iso = await createIsolatedDb();
  const [platform] = await iso.db.select({ id: platforms.id }).from(platforms).limit(1);
  if (!platform) throw new Error("falta plataforma sembrada");
  platformId = platform.id;
  quizSession = new QuizSession({ emit: () => {} });
});

afterAll(async () => {
  await quizSession.close();
  await iso.drop();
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
  if (!keep) throw new Error("falta perfil default");
  for (const row of rows) {
    if (row.id !== keep.id) {
      await iso.db.delete(profiles).where(eq(profiles.id, row.id));
    }
  }
  await iso.db
    .update(profiles)
    .set({ name: "Mi perfil", isDefault: true })
    .where(eq(profiles.id, keep.id));

  dataDir = await mkdtemp(path.join(tmpdir(), "apply-profiles-api-"));
  legacyDir = path.join(dataDir, "profile");
  await mkdir(legacyDir, { recursive: true });
  await writeFile(path.join(legacyDir, "00-personalizado.md"), "# Default\n\nArchivo propio.\n");

  imageStore = createImageStore(path.join(dataDir, "vacancy-images"));
  evictedProfileIds = [];
  removeVacancyImageSpy = vi.fn(async (vacancyId: string) => {
    await imageStore.remove(vacancyId);
  });
  removeProfileDirSpy = vi.fn(async (profileId: string) => {
    await rm(profileDir(profileId, dataDir), { recursive: true, force: true });
  });

  const profilesRepo = createProfilesRepository(iso.db);
  const applicationsRepo = createApplicationsRepository(iso.db);
  const defaultProfile = await profilesRepo.getDefault();
  if (!defaultProfile) throw new Error("falta perfil default");
  defaultProfileId = Number(defaultProfile.id);

  await ensureProfileDir(defaultProfileId, { dataDir, legacyDir });

  // Resolución dinámica sin capturar defaultProfileId ni legacyDir en runtime (AC-007)
  const resolveDir = (profileId: number) => ensureProfileDir(profileId, { dataDir });

  const ragFor = async (profileId: number) =>
    createRagIndex({
      db: iso.db,
      profileId,
      profileDir: await resolveDir(profileId),
      model: "test/embed",
      embed: fakeEmbed,
    });

  app = new Hono().basePath("/api");
  app.route(
    "/",
    healthRoutes({
      config: () => ({ bin: "claude", model: "sonnet", timeoutMs: 30_000 }),
      binaryExists: async () => true,
    }),
  );
  app.route(
    "/",
    profilesRoutes({
      repo: profilesRepo,
      initDir: (profileId) => ensureProfileDir(profileId, { dataDir }),
      countProfileFiles: async (profileId) =>
        (await listFiles(profileDir(profileId, dataDir), ".md")).length,
      removeProfileDir: removeProfileDirSpy,
      removeVacancyImage: removeVacancyImageSpy,
      evictIndex: (profileId) => {
        evictedProfileIds.push(profileId);
      },
    }),
  );
  app.route("/", channelRoutes({ repo: applicationsRepo }));
  app.route("/", gmailRoutes({ gmail: null }));
  app.route(
    "/",
    gmailSyncRoutes({
      sync: {
        status: async () => ({ lastSyncedAt: null, intervalMinutes: 15 }),
        run: async () => ({ state: "skipped", reason: "not_configured" }),
      },
    }),
  );
  app.route("/", quizRoutes({ session: quizSession, port: 3001 }));

  mountProfileMiddleware(app, profilesRepo);

  app.route("/", profileRoutes({ resolveDir }));
  app.route(
    "/",
    indexRoutes({
      getStatus: async (profileId) => (await ragFor(profileId)).getIndexStatus(),
      rebuild: async (profileId) => (await ragFor(profileId)).buildIndex(),
    }),
  );
  app.route("/", applicationRoutes({ repo: applicationsRepo }));

  return () => rm(dataDir, { recursive: true, force: true });
});

const jsonRequest = (
  method: string,
  url: string,
  body?: unknown,
  headers: Record<string, string> = {},
) =>
  app.request(`/api${url}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

describe("AC-001: API de perfiles GET/POST /api/profiles", () => {
  it("POST crea un perfil, siembra PROFILE_TEMPLATES sin copiar legacyDir y aparece en GET", async () => {
    const createRes = await jsonRequest("POST", "/profiles", { name: "Backend" });
    expect(createRes.status).toBe(201);
    const created = profileSchema.parse(await createRes.json());
    expect(created.name).toBe("Backend");
    expect(created.isDefault).toBe(false);

    const createdFiles = (await readdir(profileDir(created.id, dataDir))).sort();
    expect(createdFiles).toEqual(Object.keys(PROFILE_TEMPLATES).sort());
    expect(createdFiles).not.toContain("00-personalizado.md");

    const listRes = await app.request("/api/profiles");
    expect(listRes.status).toBe(200);
    const list = z.array(profileSchema).parse(await listRes.json());
    expect(list).toHaveLength(2);
    expect(list[0]?.isDefault).toBe(true);
    expect(list[1]).toEqual(created);
  });

  it.each([{}, { name: "" }, { name: "   " }, { name: 123 }])(
    "POST rechaza body inválido (%o) con 400",
    async (body) => {
      const res = await jsonRequest("POST", "/profiles", body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: expect.any(String) });
    },
  );

  it("GET /api/profiles/summaries retorna conteos reales sin alterar GET /api/profiles (AC-001)", async () => {
    const created = profileSchema.parse(
      await (await jsonRequest("POST", "/profiles", { name: "Frontend" })).json(),
    );
    const createdId = Number(created.id);

    const [company] = await iso.db
      .insert(companies)
      .values({ profileId: createdId, name: "Acme", normalizedName: "acme" })
      .returning();
    const [vacancy] = await iso.db
      .insert(vacancies)
      .values({
        profileId: createdId,
        platformId,
        source: "manual",
        companyId: company.id,
        title: "Frontend Dev",
      })
      .returning();
    await iso.db.insert(cvs).values({
      profileId: createdId,
      vacancyId: vacancy.id,
      title: "CV FE",
      content: "# CV",
      language: "es",
    });
    await iso.db.insert(contacts).values({
      profileId: createdId,
      companyId: company.id,
      name: "Ana",
    });

    const listRes = await app.request("/api/profiles");
    expect(listRes.status).toBe(200);
    expect(z.array(profileSchema).parse(await listRes.json())).toHaveLength(2);

    const summariesRes = await app.request("/api/profiles/summaries");
    expect(summariesRes.status).toBe(200);
    const summaries = z.array(profileSummarySchema).parse(await summariesRes.json());
    expect(summaries).toHaveLength(2);
    expect(summaries[0]).toMatchObject({
      id: String(defaultProfileId),
      vacanciesCount: 0,
      cvsCount: 0,
      contactsCount: 0,
      companiesCount: 0,
      profileFilesCount: 1,
    });
    expect(summaries[1]).toMatchObject({
      id: created.id,
      vacanciesCount: 1,
      cvsCount: 1,
      contactsCount: 1,
      companiesCount: 1,
      profileFilesCount: Object.keys(PROFILE_TEMPLATES).length,
    });
  });

  it("PATCH /api/profiles/:id renombra, promueve isDefault y rechaza entradas inválidas (AC-002)", async () => {
    const created = profileSchema.parse(
      await (await jsonRequest("POST", "/profiles", { name: "Backend" })).json(),
    );

    // Inválidos -> 400
    for (const invalid of [{}, { name: "" }, { name: "   " }, { isDefault: false }]) {
      const res = await jsonRequest("PATCH", `/profiles/${created.id}`, invalid);
      expect(res.status, JSON.stringify(invalid)).toBe(400);
    }

    // Inexistente -> 404
    expect((await jsonRequest("PATCH", "/profiles/99999", { name: "X" })).status).toBe(404);

    // Renombrar y promover a predeterminado
    const patchRes = await jsonRequest("PATCH", `/profiles/${created.id}`, {
      name: "  Platform Lead  ",
      isDefault: true,
    });
    expect(patchRes.status).toBe(200);
    const updated = profileSchema.parse(await patchRes.json());
    expect(updated).toMatchObject({ id: created.id, name: "Platform Lead", isDefault: true });

    const list = z.array(profileSchema).parse(await (await app.request("/api/profiles")).json());
    expect(list.filter((p) => p.isDefault).map((p) => p.id)).toEqual([created.id]);
    expect(list[0]?.id).toBe(created.id);
  });

  it("DELETE /api/profiles/:id responde 409 en último perfil, 404 si no existe y 200 con limpieza post-commit (AC-003 / AC-006)", async () => {
    // Último perfil -> 409 sin limpiar nada
    const lastRes = await app.request(`/api/profiles/${defaultProfileId}`, { method: "DELETE" });
    expect(lastRes.status).toBe(409);
    expect(removeProfileDirSpy).not.toHaveBeenCalled();
    expect(removeVacancyImageSpy).not.toHaveBeenCalled();
    expect(evictedProfileIds).toEqual([]);

    // Inexistente -> 404 sin limpiar nada
    const missingRes = await app.request("/api/profiles/99999", { method: "DELETE" });
    expect(missingRes.status).toBe(404);
    expect(removeProfileDirSpy).not.toHaveBeenCalled();
    expect(evictedProfileIds).toEqual([]);

    // Crear segundo perfil y sembrar vacantes con imagen en ambos perfiles
    const second = profileSchema.parse(
      await (await jsonRequest("POST", "/profiles", { name: "Secundario" })).json(),
    );
    const [defVacancy] = await iso.db
      .insert(vacancies)
      .values({
        profileId: defaultProfileId,
        platformId,
        source: "manual",
        title: "Vacante Default",
      })
      .returning();
    const [secVacancy] = await iso.db
      .insert(vacancies)
      .values({
        profileId: Number(second.id),
        platformId,
        source: "manual",
        title: "Vacante Secundaria",
      })
      .returning();

    const tinyPng = Buffer.from("iVBORw0KGgo=", "base64").toString("base64");
    await imageStore.save(String(defVacancy.id), { mediaType: "image/png", data: tinyPng });
    await imageStore.save(String(secVacancy.id), { mediaType: "image/png", data: tinyPng });

    // Eliminar el perfil predeterminado -> promueve second y limpia solo los recursos del eliminado
    const delRes = await app.request(`/api/profiles/${defaultProfileId}`, { method: "DELETE" });
    expect(delRes.status).toBe(200);
    const body = deleteProfileSchema.parse(await delRes.json());
    expect(body).toEqual({
      deletedId: String(defaultProfileId),
      fallbackProfileId: second.id,
      promotedDefaultId: second.id,
    });

    // Post-commit cleanup aplicado únicamente al perfil borrado
    expect(evictedProfileIds).toEqual([defaultProfileId]);
    expect(removeProfileDirSpy).toHaveBeenCalledWith(String(defaultProfileId));
    expect(removeVacancyImageSpy).toHaveBeenCalledWith(String(defVacancy.id));
    expect(removeVacancyImageSpy).not.toHaveBeenCalledWith(String(secVacancy.id));

    await expect(stat(profileDir(defaultProfileId, dataDir))).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect(await imageStore.read(String(defVacancy.id))).toBeNull();
    // Los recursos del perfil sobreviviente permanecen intactos
    expect(await imageStore.read(String(secVacancy.id))).not.toBeNull();
    expect((await readdir(profileDir(second.id, dataDir))).length).toBeGreaterThan(0);

    // AC-007: tras eliminar el default inicial, resolveDir sigue sirviendo el nuevo perfil default
    const filesRes = await app.request("/api/profile");
    expect(filesRes.status).toBe(200);
    const files = (await filesRes.json()) as ProfileFile[];
    expect(files.map((f) => f.name)).not.toContain("00-personalizado.md");
    expect(files.map((f) => f.name).sort()).toEqual(Object.keys(PROFILE_TEMPLATES).sort());
  });

  it("DELETE /api/profiles/:id no ejecuta limpieza post-commit si falla la transacción en BD (AC-006)", async () => {
    const failingRepo = {
      ...createProfilesRepository(iso.db),
      remove: vi.fn(async () => {
        throw new Error("fallo simulado de transacción");
      }),
    };
    const removeDir = vi.fn(async () => {});
    const removeImg = vi.fn(async () => {});
    const evict = vi.fn();

    const isolatedApp = new Hono().basePath("/api").route(
      "/",
      profilesRoutes({
        repo: failingRepo,
        removeProfileDir: removeDir,
        removeVacancyImage: removeImg,
        evictIndex: evict,
      }),
    );

    const res = await isolatedApp.request(`/api/profiles/${defaultProfileId}`, {
      method: "DELETE",
    });
    expect(res.status).toBe(500);
    expect(removeDir).not.toHaveBeenCalled();
    expect(removeImg).not.toHaveBeenCalled();
    expect(evict).not.toHaveBeenCalled();
  });
});

describe("AC-002: rutas globales no interceptadas por resolveProfile", () => {
  it("GET /profiles, /health, /channels, /gmail/status y /quiz/status responden 200 con Cookie y X-Profile-Id inexistentes", async () => {
    const headers = {
      [PROFILE_HEADER]: "99999",
      Cookie: `${PROFILE_COOKIE}=99999`,
    };

    const profilesRes = await app.request("/api/profiles", { headers });
    expect(profilesRes.status).toBe(200);
    expect(z.array(profileSchema).parse(await profilesRes.json())).toHaveLength(1);

    const healthRes = await app.request("/api/health", { headers });
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toMatchObject({ ok: true });

    const channelsRes = await app.request("/api/channels", { headers });
    expect(channelsRes.status).toBe(200);
    const channels = (await channelsRes.json()) as Channel[];
    expect(channels.length).toBeGreaterThan(0);

    const gmailRes = await app.request("/api/gmail/status", { headers });
    expect(gmailRes.status).toBe(200);

    const gmailSyncRes = await app.request("/api/gmail/sync", { headers });
    expect(gmailSyncRes.status).toBe(200);

    const quizRes = await app.request("/api/quiz/status", { headers });
    expect(quizRes.status).toBe(200);

    const quizWsRes = await app.request("/api/quiz/ws-info", { headers });
    expect(quizWsRes.status).toBe(200);
  });

  it("applicationRoutes ya no expone GET /channels (extraído a channelRoutes)", async () => {
    const onlyApps = new Hono()
      .basePath("/api")
      .route("/", applicationRoutes({ repo: createApplicationsRepository(iso.db) }));
    expect((await onlyApps.request("/api/channels")).status).toBe(404);
  });
});

describe("AC-003 & AC-004: resolución de perfil y aislamiento de archivos /api/profile*", () => {
  it("guardar, renombrar, reordenar y borrar en perfil 2 no altera el perfil default", async () => {
    const created = profileSchema.parse(
      await (await jsonRequest("POST", "/profiles", { name: "Frontend" })).json(),
    );
    const p2Header = { [PROFILE_HEADER]: created.id };
    const p2Cookie = { Cookie: `${PROFILE_COOKIE}=${created.id}` };

    // Guardar un archivo nuevo en perfil 2 con X-Profile-Id
    const putRes = await jsonRequest(
      "PUT",
      "/profile/99-extra",
      { content: "# Extra\n\nReact y CSS.\n" },
      p2Header,
    );
    expect(putRes.status).toBe(200);

    // Renombrar con cookie apply_profile_id
    const renameRes = await jsonRequest(
      "POST",
      "/profile/99-extra.md/rename",
      { to: "98-react" },
      p2Cookie,
    );
    expect(renameRes.status).toBe(200);
    expect(await renameRes.json()).toEqual({ name: "98-react.md" });

    // Reordenar en perfil 2
    const order: ProfileOrder = { mode: "custom", order: ["98-react.md", "00-perfil.md"] };
    const orderRes = await jsonRequest("PUT", "/profile-order", order, p2Header);
    expect(orderRes.status).toBe(200);

    // Borrar una plantilla en perfil 2
    const delRes = await app.request("/api/profile/03-proyectos.md", {
      method: "DELETE",
      headers: p2Cookie,
    });
    expect(delRes.status).toBe(200);

    // Verificar estado de perfil 2 (con prioridad de X-Profile-Id sobre cookie distinta)
    const p2Files = (await (
      await app.request("/api/profile", {
        headers: {
          [PROFILE_HEADER]: created.id,
          Cookie: `${PROFILE_COOKIE}=${defaultProfileId}`,
        },
      })
    ).json()) as ProfileFile[];
    expect(p2Files[0]?.name).toBe("98-react.md");
    expect(p2Files.map((f) => f.name)).not.toContain("03-proyectos.md");
    expect(p2Files.map((f) => f.name)).not.toContain("00-personalizado.md");

    // El perfil default sigue intacto con su archivo propio y orden por defecto
    const defaultFiles = (await (await app.request("/api/profile")).json()) as ProfileFile[];
    expect(defaultFiles.map((f) => f.name)).toEqual(["00-personalizado.md"]);
    expect(
      await readFile(
        path.join(profileDir(defaultProfileId, dataDir), "00-personalizado.md"),
        "utf8",
      ),
    ).toBe("# Default\n\nArchivo propio.\n");

    const defaultOrder = (await (await app.request("/api/profile-order")).json()) as ProfileOrder;
    expect(defaultOrder).toEqual({ mode: "alpha", order: [] });
  });

  it("devuelve 400 para formato inválido y 404 para perfil inexistente en /api/profile", async () => {
    expect(
      (await app.request("/api/profile", { headers: { [PROFILE_HEADER]: "no-num" } })).status,
    ).toBe(400);
    expect(
      (await app.request("/api/profile", { headers: { Cookie: `${PROFILE_COOKIE}=no-num` } }))
        .status,
    ).toBe(400);
    expect(
      (await app.request("/api/profile", { headers: { [PROFILE_HEADER]: "99999" } })).status,
    ).toBe(404);
    expect(
      (await app.request("/api/profile", { headers: { Cookie: `${PROFILE_COOKIE}=99999` } }))
        .status,
    ).toBe(404);
  });

  it("GET /api/index/status y POST /api/index/rebuild operan aislados por profileId", async () => {
    const created = profileSchema.parse(
      await (await jsonRequest("POST", "/profiles", { name: "Data" })).json(),
    );
    const p2Header = { [PROFILE_HEADER]: created.id };

    // Reconstruir solo el perfil default
    const defRebuild = (await (
      await app.request("/api/index/rebuild", { method: "POST" })
    ).json()) as IndexStatus;
    expect(defRebuild.stale).toBe(false);
    expect(defRebuild.chunks).toBeGreaterThan(0);

    // El perfil 2 sigue stale y con 0 chunks en BD
    const p2StatusBefore = (await (
      await app.request("/api/index/status", { headers: p2Header })
    ).json()) as IndexStatus;
    expect(p2StatusBefore.stale).toBe(true);
    expect(p2StatusBefore.chunks).toBe(0);

    // Reconstruir perfil 2
    const p2Rebuild = (await (
      await app.request("/api/index/rebuild", { method: "POST", headers: p2Header })
    ).json()) as IndexStatus;
    expect(p2Rebuild.stale).toBe(false);
    expect(p2Rebuild.chunks).toBeGreaterThan(0);

    // Cada perfil conserva sus propias filas en profile_chunks
    const defStatusAfter = (await (await app.request("/api/index/status")).json()) as IndexStatus;
    expect(defStatusAfter.chunks).toBe(defRebuild.chunks);
    expect(defStatusAfter.stale).toBe(false);
  });
});
