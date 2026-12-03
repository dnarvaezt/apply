import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Channel, IndexStatus, Profile, ProfileFile, ProfileOrder } from "@apply/shared";
import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { profiles } from "#db";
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
import { ensureProfileDir, profileDir } from "../storage.ts";
import { PROFILE_TEMPLATES } from "../templates.ts";
import { createIsolatedDb, type IsolatedDb } from "../test/test-db.ts";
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

let iso: IsolatedDb;
let dataDir: string;
let legacyDir: string;
let defaultProfileId: number;
let app: Hono;
let quizSession: QuizSession;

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
  quizSession = new QuizSession({ emit: () => {} });
});

afterAll(async () => {
  await quizSession.close();
  await iso.drop();
});

beforeEach(async () => {
  await iso.db.execute(sql`TRUNCATE profile_chunks RESTART IDENTITY`);
  await iso.db.delete(profiles).where(eq(profiles.isDefault, false));

  dataDir = await mkdtemp(path.join(tmpdir(), "apply-profiles-api-"));
  legacyDir = path.join(dataDir, "profile");
  await mkdir(legacyDir, { recursive: true });
  await writeFile(path.join(legacyDir, "00-personalizado.md"), "# Default\n\nArchivo propio.\n");

  const profilesRepo = createProfilesRepository(iso.db);
  const applicationsRepo = createApplicationsRepository(iso.db);
  const defaultProfile = await profilesRepo.getDefault();
  if (!defaultProfile) throw new Error("falta perfil default");
  defaultProfileId = Number(defaultProfile.id);

  await ensureProfileDir(defaultProfileId, { dataDir, legacyDir });

  const resolveDir = (profileId: number) =>
    ensureProfileDir(
      profileId,
      profileId === defaultProfileId ? { dataDir, legacyDir } : { dataDir },
    );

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

  it("no expone PATCH ni DELETE sobre /api/profiles/:id", async () => {
    const patch = await jsonRequest("PATCH", `/profiles/${defaultProfileId}`, { name: "Otro" });
    const del = await app.request(`/api/profiles/${defaultProfileId}`, { method: "DELETE" });
    expect([404, 405]).toContain(patch.status);
    expect([404, 405]).toContain(del.status);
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
