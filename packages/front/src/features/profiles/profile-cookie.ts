import type { Profile } from "@apply/shared";

export const PROFILE_COOKIE_NAME = "apply_profile_id";
const PROFILE_COOKIE_MAX_AGE = 31536000;

/** Lee `apply_profile_id` desde `document.cookie` (o desde una cadena explícita en pruebas). */
export function readProfileCookie(source?: string): string | null {
  const raw = source ?? (typeof document === "undefined" ? "" : document.cookie);
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const trimmed = part.trim();
    const separator = trimmed.indexOf("=");
    if (separator === -1) continue;
    const name = trimmed.slice(0, separator).trim();
    if (name !== PROFILE_COOKIE_NAME) continue;
    const value = trimmed.slice(separator + 1).trim();
    if (!value) return null;
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return null;
}

/** Escribe la cookie `apply_profile_id` como única persistencia de perfil en cliente. */
export function writeProfileCookie(profileId: string): void {
  if (typeof document === "undefined") return;
  // biome-ignore lint/suspicious/noDocumentCookie: la cookie apply_profile_id es la única persistencia requerida (REQ-001)
  document.cookie = `${PROFILE_COOKIE_NAME}=${encodeURIComponent(profileId)}; path=/; SameSite=Lax; Max-Age=${PROFILE_COOKIE_MAX_AGE}`;
}

/** Valida el perfil de la cookie contra la lista real; cae al perfil por defecto si falta o quedó obsoleto. */
export function resolveInitialProfile(
  profiles: Profile[],
  cookieProfileId: string | null,
): Profile | null {
  if (cookieProfileId !== null) {
    const match = profiles.find((p) => p.id === cookieProfileId);
    if (match) return match;
  }
  return profiles.find((p) => p.isDefault) ?? profiles[0] ?? null;
}

/**
 * Destino de redirección al cambiar o crear perfil desde una ruta de detalle dependiente de entidad.
 * `/vacancies/new` permanece en su ruta; `/vacancies/:id*` vuelve a `/vacancies`; `/companies/:id*`
 * vuelve a `/companies`; `/profile/:file` vuelve a `/profile`.
 */
export function profileSwitchRedirect(pathname: string): string | null {
  const normalized =
    pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  if (normalized.startsWith("/vacancies/") && normalized !== "/vacancies/new") {
    return "/vacancies";
  }
  if (normalized.startsWith("/companies/")) {
    return "/companies";
  }
  if (normalized.startsWith("/profile/")) {
    return "/profile";
  }
  return null;
}
