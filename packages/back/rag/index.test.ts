import { beforeEach, describe, expect, it, vi } from "vitest";

const getDbMock = vi.fn(() => ({ __fakeDb: true }));
const resolveDefaultProfileIdMock = vi.fn<(...args: unknown[]) => Promise<number>>(async () => 1);
const ensureProfileDirMock = vi.fn<(...args: unknown[]) => Promise<string>>(
  async (id) => `/tmp/profiles/${String(id)}`,
);
const listFilesMock = vi.fn<(...args: unknown[]) => Promise<string[]>>(async () => []);
const sourcesMock = vi.fn(async () => []);
const summaryMock = vi.fn(async () => ({ chunks: 0, builtAt: null }));

vi.mock("../db.ts", () => ({
  getDb: () => getDbMock(),
}));

vi.mock("../profiles/repository.ts", () => ({
  resolveDefaultProfileId: (...args: unknown[]) => resolveDefaultProfileIdMock(...args),
}));

vi.mock("../storage.ts", () => ({
  PROFILE_DIR: "/tmp/legacy-profile",
  ensureProfileDir: (...args: unknown[]) => ensureProfileDirMock(...args),
  listFiles: (...args: unknown[]) => listFilesMock(...args),
  mtime: vi.fn(async () => Date.now()),
}));

vi.mock("./repository.ts", () => ({
  createProfileChunksRepository: () => ({
    sources: sourcesMock,
    summary: summaryMock,
    replace: vi.fn(),
    similar: vi.fn(async () => []),
    always: vi.fn(async () => []),
  }),
}));

vi.mock("./embed.ts", () => ({
  EMBED_MODEL: "test/embed",
  embed: vi.fn(async () => []),
}));

describe("rag/index resolución dinámica por profileId y eviction (AC-006 / AC-007)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("con profileId explícito no consulta resolveDefaultProfileId ni pasa legacyDir", async () => {
    const mod = await import("./index.ts");
    await mod.getIndexStatus(42);

    expect(resolveDefaultProfileIdMock).not.toHaveBeenCalled();
    expect(ensureProfileDirMock).toHaveBeenCalledTimes(1);
    expect(ensureProfileDirMock).toHaveBeenCalledWith(42);
  });

  it("evictProfileIndex desaloja la caché en memoria y fuerza reconstruir el índice del perfil", async () => {
    const mod = await import("./index.ts");
    await mod.getIndexStatus(77);
    await mod.getIndexStatus(77);
    expect(ensureProfileDirMock).toHaveBeenCalledTimes(1);

    mod.evictProfileIndex(77);
    await mod.getIndexStatus(77);
    expect(ensureProfileDirMock).toHaveBeenCalledTimes(2);
    expect(resolveDefaultProfileIdMock).not.toHaveBeenCalled();
  });

  it("sin profileId consulta resolveDefaultProfileId y usa legacyDir", async () => {
    resolveDefaultProfileIdMock.mockResolvedValueOnce(99);
    const mod = await import("./index.ts");
    await mod.getIndexStatus();

    expect(resolveDefaultProfileIdMock).toHaveBeenCalledTimes(1);
    expect(ensureProfileDirMock).toHaveBeenCalledWith(99, { legacyDir: "/tmp/legacy-profile" });
  });
});
