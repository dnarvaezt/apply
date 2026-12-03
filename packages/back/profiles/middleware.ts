import type { Hono, MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { parseId } from "../ids.ts";
import type { ProfilesRepository } from "./repository.ts";

export const PROFILE_HEADER = "X-Profile-Id";
export const PROFILE_COOKIE = "apply_profile_id";

export interface ProfileVariables {
  profileId: number;
}

export type ProfileEnv = {
  Variables: ProfileVariables;
};

declare module "hono" {
  interface ContextVariableMap {
    profileId: number;
  }
}

/**
 * Prefijos con alcance de perfil (REQ-003). Nunca incluyen rutas globales:
 * `/health`, `/profiles*`, `/channels`, `/gmail/*` ni `/quiz/*`.
 */
export const SCOPED_PROFILE_PATHS = [
  "/profile/*",
  "/profile-order",
  "/index/*",
  "/vacancies/*",
  "/companies/*",
  "/cvs/*",
  "/applications/*",
  "/contacts/*",
  "/metrics/*",
  "/email-drafts/*",
] as const;

/**
 * Resuelve el perfil activo en rutas scoped:
 * 1. Header `X-Profile-Id` (prioritario)
 * 2. Cookie `apply_profile_id`
 * 3. Perfil con `is_default = true`
 *
 * Ante un valor explícito mal formado responde `400`; ante un id inexistente responde `404`
 * sin hacer fallback al perfil por defecto (REQ-004).
 */
export function resolveProfile(profilesRepo: ProfilesRepository): MiddlewareHandler<ProfileEnv> {
  return async (c, next) => {
    const headerValue = c.req.header(PROFILE_HEADER);
    const raw = headerValue !== undefined ? headerValue : getCookie(c, PROFILE_COOKIE);

    if (raw === undefined) {
      const defaultProfile = await profilesRepo.getDefault();
      if (!defaultProfile) {
        return c.json({ error: "No existe un perfil por defecto" }, 500);
      }
      c.set("profileId", Number(defaultProfile.id));
      await next();
      return;
    }

    const numeric = parseId(raw.trim());
    if (numeric === null) {
      return c.json({ error: "Id de perfil inválido" }, 400);
    }

    const profile = await profilesRepo.get(String(numeric));
    if (!profile) {
      return c.json({ error: "Perfil no encontrado" }, 404);
    }

    c.set("profileId", numeric);
    await next();
  };
}

/** Monta `resolveProfile` únicamente sobre los prefijos con alcance de perfil. */
export function mountProfileMiddleware(app: Hono, profilesRepo: ProfilesRepository): void {
  const middleware = resolveProfile(profilesRepo);
  for (const pattern of SCOPED_PROFILE_PATHS) {
    app.use(pattern, middleware);
  }
}
