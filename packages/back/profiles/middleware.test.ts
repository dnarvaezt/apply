import type { Profile } from "@apply/shared";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import {
  mountProfileMiddleware,
  PROFILE_COOKIE,
  PROFILE_HEADER,
  resolveProfile,
} from "./middleware.ts";
import type { ProfilesRepository } from "./repository.ts";

const DEFAULT_PROFILE: Profile = {
  id: "1",
  name: "Mi perfil",
  isDefault: true,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const SECOND_PROFILE: Profile = {
  id: "2",
  name: "Backend",
  isDefault: false,
  createdAt: "2026-01-02T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
};

function makeRepo(profiles: Profile[] = [DEFAULT_PROFILE, SECOND_PROFILE]): ProfilesRepository {
  return {
    list: vi.fn(async () => profiles),
    listSummaries: vi.fn(async () =>
      profiles.map((p) => ({
        ...p,
        vacanciesCount: 0,
        cvsCount: 0,
        contactsCount: 0,
        companiesCount: 0,
      })),
    ),
    get: vi.fn(async (id: string) => profiles.find((p) => p.id === id) ?? null),
    getDefault: vi.fn(async () => profiles.find((p) => p.isDefault) ?? null),
    create: vi.fn(async ({ name }) => ({
      id: "3",
      name,
      isDefault: false,
      createdAt: "2026-01-03T00:00:00.000Z",
      updatedAt: "2026-01-03T00:00:00.000Z",
    })),
    update: vi.fn(async () => null),
    remove: vi.fn(async () => ({ status: "not_found" as const })),
  };
}

function makeApp(repo: ProfilesRepository) {
  const app = new Hono().basePath("/api");
  app.get("/health", (c) => c.json({ ok: true }));
  app.get("/profiles", (c) => c.json([]));
  app.get("/profiles/summaries", (c) => c.json([]));
  app.patch("/profiles/:id", (c) => c.json({ id: c.req.param("id") }));
  app.delete("/profiles/:id", (c) => c.json({ deletedId: c.req.param("id") }));
  app.get("/channels", (c) => c.json([]));
  app.get("/gmail/status", (c) => c.json({ state: "not_configured" }));
  app.get("/quiz/status", (c) => c.json({ status: "idle" }));

  mountProfileMiddleware(app, repo);

  app.get("/profile", (c) => c.json({ profileId: c.get("profileId") }));
  app.get("/profile-order", (c) => c.json({ profileId: c.get("profileId") }));
  app.get("/index/status", (c) => c.json({ profileId: c.get("profileId") }));
  app.get("/vacancies", (c) => c.json({ profileId: c.get("profileId") }));
  app.get("/companies", (c) => c.json({ profileId: c.get("profileId") }));
  app.get("/companies/:id", (c) => c.json({ profileId: c.get("profileId") }));
  app.post("/companies/:id/archive", (c) => c.json({ profileId: c.get("profileId") }));
  return app;
}

describe("resolveProfile middleware (AC-002 / AC-003)", () => {
  it("sin header ni cookie resuelve al perfil default", async () => {
    const repo = makeRepo();
    const app = makeApp(repo);
    const res = await app.request("/api/profile");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ profileId: 1 });
    expect(repo.getDefault).toHaveBeenCalledTimes(1);
  });

  it("usa la cookie apply_profile_id cuando no hay header X-Profile-Id", async () => {
    const repo = makeRepo();
    const app = makeApp(repo);
    const res = await app.request("/api/profile", {
      headers: { Cookie: `${PROFILE_COOKIE}=2` },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ profileId: 2 });
  });

  it("prioriza X-Profile-Id sobre la cookie apply_profile_id incluso si la cookie apunta a otro perfil o inválido", async () => {
    const repo = makeRepo();
    const app = makeApp(repo);
    const res = await app.request("/api/profile", {
      headers: {
        [PROFILE_HEADER]: "2",
        Cookie: `${PROFILE_COOKIE}=99999`,
      },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ profileId: 2 });
  });

  it.each([
    ["header no numérico", { [PROFILE_HEADER]: "no-num" }],
    ["header cero", { [PROFILE_HEADER]: "0" }],
    ["header negativo", { [PROFILE_HEADER]: "-2" }],
    ["header vacío", { [PROFILE_HEADER]: "" }],
    [
      "header inválido aun con cookie válida",
      { [PROFILE_HEADER]: "no-num", Cookie: `${PROFILE_COOKIE}=1` },
    ],
    ["cookie no numérica", { Cookie: `${PROFILE_COOKIE}=no-num` }],
    ["cookie path traversal", { Cookie: `${PROFILE_COOKIE}=../1` }],
  ])("responde 400 sin fallback ante formato inválido: %s", async (_label, headers) => {
    const repo = makeRepo();
    const app = makeApp(repo);
    const res = await app.request("/api/profile", { headers });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: expect.any(String) });
    expect(repo.getDefault).not.toHaveBeenCalled();
  });

  it.each([
    ["header inexistente", { [PROFILE_HEADER]: "99999" }],
    [
      "header inexistente aun con cookie válida",
      { [PROFILE_HEADER]: "99999", Cookie: `${PROFILE_COOKIE}=1` },
    ],
    ["cookie inexistente sin header", { Cookie: `${PROFILE_COOKIE}=99999` }],
  ])("responde 404 sin fallback cuando el perfil no existe: %s", async (_label, headers) => {
    const repo = makeRepo();
    const app = makeApp(repo);
    const res = await app.request("/api/profile", { headers });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: expect.any(String) });
    expect(repo.getDefault).not.toHaveBeenCalled();
  });

  it("no intercepta rutas globales aunque lleguen X-Profile-Id y Cookie inexistentes", async () => {
    const repo = makeRepo();
    const app = makeApp(repo);
    const headers = {
      [PROFILE_HEADER]: "99999",
      Cookie: `${PROFILE_COOKIE}=99999`,
    };
    for (const url of [
      "/api/health",
      "/api/profiles",
      "/api/channels",
      "/api/gmail/status",
      "/api/quiz/status",
    ]) {
      const res = await app.request(url, { headers });
      expect(res.status, url).toBe(200);
    }
    expect(repo.get).not.toHaveBeenCalled();
    expect(repo.getDefault).not.toHaveBeenCalled();
  });

  it("no intercepta GET /api/profiles/summaries ni PATCH/DELETE /api/profiles/:id con header inválido", async () => {
    const repo = makeRepo();
    const app = makeApp(repo);
    const headers = { [PROFILE_HEADER]: "no-num" };
    expect((await app.request("/api/profiles/summaries", { headers })).status).toBe(200);
    expect((await app.request("/api/profiles/1", { method: "PATCH", headers })).status).toBe(200);
    expect((await app.request("/api/profiles/1", { method: "DELETE", headers })).status).toBe(200);
    expect(repo.get).not.toHaveBeenCalled();
    expect(repo.getDefault).not.toHaveBeenCalled();
  });

  it("se aplica también a /profile-order, /index/status, /vacancies y /companies/*", async () => {
    const repo = makeRepo();
    const app = makeApp(repo);
    for (const url of [
      "/api/profile-order",
      "/api/index/status",
      "/api/vacancies",
      "/api/companies",
      "/api/companies/10",
    ]) {
      const ok = await app.request(url, { headers: { [PROFILE_HEADER]: "2" } });
      expect(ok.status, url).toBe(200);
      expect(await ok.json()).toEqual({ profileId: 2 });

      const missing = await app.request(url, { headers: { [PROFILE_HEADER]: "99999" } });
      expect(missing.status, url).toBe(404);
    }

    const archivedOk = await app.request("/api/companies/10/archive", {
      method: "POST",
      headers: { Cookie: `${PROFILE_COOKIE}=2` },
    });
    expect(archivedOk.status).toBe(200);
    expect(await archivedOk.json()).toEqual({ profileId: 2 });

    const archivedBad = await app.request("/api/companies/10/archive", {
      method: "POST",
      headers: { [PROFILE_HEADER]: "no-num" },
    });
    expect(archivedBad.status).toBe(400);
  });

  it("responde 500 si no existe perfil por defecto en el fallback", async () => {
    const repo = makeRepo([]);
    const app = new Hono();
    app.use("/profile/*", resolveProfile(repo));
    app.get("/profile", (c) => c.json({ profileId: c.get("profileId") }));
    const res = await app.request("/profile");
    expect(res.status).toBe(500);
  });
});
