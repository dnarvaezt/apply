import { rm } from "node:fs/promises";
import type { DeleteProfileResponse, ProfileSummary } from "@apply/shared";
import { Hono } from "hono";
import { z } from "zod";
import { evictProfileIndex } from "../rag/index.ts";
import { ensureProfileDir, listFiles, profileDir } from "../storage.ts";
import type { ProfilesRepository } from "./repository.ts";

export interface ProfilesRoutesDeps {
  repo: ProfilesRepository;
  /** Inicializa `data/profiles/<id>/` sembrado con `PROFILE_TEMPLATES` (sin `legacyDir`). */
  initDir?: (profileId: string) => Promise<string>;
  /** Cuenta los archivos `.md` existentes en `data/profiles/<id>/` sin crear el directorio. */
  countProfileFiles?: (profileId: string) => Promise<number>;
  /** Elimina `data/profiles/<id>/` solo después de confirmar el commit en Postgres. */
  removeProfileDir?: (profileId: string) => Promise<void>;
  /** Elimina las imágenes asociadas a una vacante borrada tras confirmar el commit. */
  removeVacancyImage?: (vacancyId: string) => Promise<void>;
  /** Desaloja el índice RAG en memoria para el perfil borrado tras confirmar el commit. */
  evictIndex?: (profileId: number) => void;
}

const createProfileSchema = z.object({
  name: z.string().trim().min(1, "El nombre del perfil es obligatorio"),
});

const updateProfileSchema = z
  .object({
    name: z.string().trim().min(1, "El nombre del perfil es obligatorio").optional(),
    isDefault: z.literal(true).optional(),
  })
  .refine((data) => data.name !== undefined || data.isDefault !== undefined, {
    message: "Debe indicar al menos un campo para actualizar",
  });

/** Rutas globales de gestión de perfiles: listar, resúmenes, crear, editar y eliminar. */
export function profilesRoutes({
  repo,
  initDir = (profileId) => ensureProfileDir(profileId),
  countProfileFiles = async (profileId) => (await listFiles(profileDir(profileId), ".md")).length,
  removeProfileDir = (profileId) => rm(profileDir(profileId), { recursive: true, force: true }),
  removeVacancyImage = async () => {},
  evictIndex = (profileId) => evictProfileIndex(profileId),
}: ProfilesRoutesDeps) {
  return new Hono()
    .get("/profiles", async (c) => c.json(await repo.list()))

    .get("/profiles/summaries", async (c) => {
      const rows = await repo.listSummaries();
      const summaries: ProfileSummary[] = await Promise.all(
        rows.map(async (row) => ({
          ...row,
          profileFilesCount: await countProfileFiles(row.id),
        })),
      );
      return c.json(summaries);
    })

    .post("/profiles", async (c) => {
      const parsed = createProfileSchema.safeParse(await c.req.json().catch(() => undefined));
      if (!parsed.success) return c.json({ error: z.prettifyError(parsed.error) }, 400);
      const created = await repo.create(parsed.data);
      await initDir(created.id);
      return c.json(created, 201);
    })

    .patch("/profiles/:id", async (c) => {
      const parsed = updateProfileSchema.safeParse(await c.req.json().catch(() => undefined));
      if (!parsed.success) return c.json({ error: z.prettifyError(parsed.error) }, 400);
      const updated = await repo.update(c.req.param("id"), parsed.data);
      if (!updated) return c.json({ error: "Perfil no encontrado" }, 404);
      return c.json(updated);
    })

    .delete("/profiles/:id", async (c) => {
      const result = await repo.remove(c.req.param("id"));
      if (result.status === "not_found") {
        return c.json({ error: "Perfil no encontrado" }, 404);
      }
      if (result.status === "last_profile") {
        return c.json({ error: "No se puede eliminar el único perfil existente" }, 409);
      }

      evictIndex(Number(result.deletedId));
      await Promise.all([
        removeProfileDir(result.deletedId),
        ...result.deletedVacancyIds.map((vacancyId) => removeVacancyImage(vacancyId)),
      ]);

      const response: DeleteProfileResponse = {
        deletedId: result.deletedId,
        fallbackProfileId: result.fallbackProfileId,
        promotedDefaultId: result.promotedDefaultId,
      };
      return c.json(response);
    });
}
