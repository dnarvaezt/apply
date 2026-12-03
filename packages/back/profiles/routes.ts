import { Hono } from "hono";
import { z } from "zod";
import { ensureProfileDir } from "../storage.ts";
import type { ProfilesRepository } from "./repository.ts";

export interface ProfilesRoutesDeps {
  repo: ProfilesRepository;
  /** Inicializa `data/profiles/<id>/` sembrado con `PROFILE_TEMPLATES` (sin `legacyDir`). */
  initDir?: (profileId: string) => Promise<string>;
}

const createProfileSchema = z.object({
  name: z.string().trim().min(1, "El nombre del perfil es obligatorio"),
});

/** Rutas globales de gestión de perfiles: listar y crear (REQ-001; sin PATCH ni DELETE). */
export function profilesRoutes({
  repo,
  initDir = (profileId) => ensureProfileDir(profileId),
}: ProfilesRoutesDeps) {
  return new Hono()
    .get("/profiles", async (c) => c.json(await repo.list()))

    .post("/profiles", async (c) => {
      const parsed = createProfileSchema.safeParse(await c.req.json().catch(() => undefined));
      if (!parsed.success) return c.json({ error: z.prettifyError(parsed.error) }, 400);
      const created = await repo.create(parsed.data);
      await initDir(created.id);
      return c.json(created, 201);
    });
}
