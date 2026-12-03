import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { profiles } from "#db";
import { createIsolatedDb, type IsolatedDb } from "../test/test-db.ts";
import { createProfilesRepository, resolveDefaultProfileId } from "./repository.ts";

let iso: IsolatedDb;

beforeAll(async () => {
  iso = await createIsolatedDb();
});

beforeEach(async () => {
  await iso.db.delete(profiles).where(eq(profiles.isDefault, false));
});

afterAll(async () => {
  await iso.drop();
});

describe("profiles repository", () => {
  it("obtiene el perfil por defecto sembrado y resuelve su id dinámicamente", async () => {
    const repo = createProfilesRepository(iso.db);
    const def = await repo.getDefault();
    expect(def).not.toBeNull();
    expect(def?.name).toBe("Mi perfil");
    expect(def?.isDefault).toBe(true);
    expect(await resolveDefaultProfileId(iso.db)).toBe(Number(def?.id));
  });

  it("crea perfiles secundarios, lista con el default primero y consulta por id", async () => {
    const repo = createProfilesRepository(iso.db);
    const created = await repo.create({ name: "  Backend Senior  " });
    expect(created.name).toBe("Backend Senior");
    expect(created.isDefault).toBe(false);
    expect(Number(created.id)).toBeGreaterThan(0);

    const fetched = await repo.get(created.id);
    expect(fetched).toEqual(created);
    expect(await repo.get("999999")).toBeNull();
    expect(await repo.get("invalido")).toBeNull();
    expect(await repo.get("../1")).toBeNull();

    const list = await repo.list();
    expect(list).toHaveLength(2);
    expect(list[0]?.isDefault).toBe(true);
    expect(list[1]?.id).toBe(created.id);
  });

  it("rechaza crear perfiles con nombre vacío o solo espacios", async () => {
    const repo = createProfilesRepository(iso.db);
    await expect(repo.create({ name: "" })).rejects.toThrow(/nombre/i);
    await expect(repo.create({ name: "   " })).rejects.toThrow(/nombre/i);
  });

  it("resolveDefaultProfileId funciona cuando el perfil por defecto tiene id != 1", async () => {
    const repo = createProfilesRepository(iso.db);
    const second = await repo.create({ name: "Secundario" });
    const currentDefault = await repo.getDefault();
    if (!currentDefault) throw new Error("falta perfil default");

    await iso.db.transaction(async (tx) => {
      await tx
        .update(profiles)
        .set({ isDefault: false })
        .where(eq(profiles.id, Number(currentDefault.id)));
      await tx
        .update(profiles)
        .set({ isDefault: true })
        .where(eq(profiles.id, Number(second.id)));
      const resolved = await resolveDefaultProfileId(tx);
      expect(resolved).toBe(Number(second.id));
      expect(resolved).not.toBe(1);
      // Restauramos el estado para no afectar otros tests
      await tx
        .update(profiles)
        .set({ isDefault: false })
        .where(eq(profiles.id, Number(second.id)));
      await tx
        .update(profiles)
        .set({ isDefault: true })
        .where(eq(profiles.id, Number(currentDefault.id)));
    });
  });

  it("resolveDefaultProfileId falla si no existe ningún perfil por defecto", async () => {
    await iso.db
      .transaction(async (tx) => {
        await tx.update(profiles).set({ isDefault: false });
        await expect(resolveDefaultProfileId(tx)).rejects.toThrow(/perfil por defecto/i);
        throw new Error("rollback");
      })
      .catch((err: unknown) => {
        if (!(err instanceof Error) || err.message !== "rollback") throw err;
      });
  });
});
