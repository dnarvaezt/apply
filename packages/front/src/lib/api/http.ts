export const PROFILE_HEADER = "X-Profile-Id";

let activeProfileId: string | null = null;

/** Fija el perfil activo para enviarlo en `X-Profile-Id` en cada petición HTTP. */
export function setActiveProfileId(id: string | null): void {
  activeProfileId = id;
}

/** Devuelve el identificador del perfil activo sincronizado en memoria, o `null` si aún no se fijó. */
export function getActiveProfileId(): string | null {
  return activeProfileId;
}

/** Cabecera `X-Profile-Id` lista para propagar en `fetch`; vacía si no hay perfil activo. */
export function profileHeaders(): Record<string, string> {
  return activeProfileId ? { [PROFILE_HEADER]: activeProfileId } : {};
}

export interface ApiErrorDetails {
  existingId?: string;
  archived?: boolean;
  existingVacancyId?: string;
}

/** Error HTTP tipado que preserva `Error.message`, `status` e IDs de conflicto `409` (#110). */
export class ApiError extends Error {
  readonly status: number;
  readonly existingId?: string;
  readonly archived?: boolean;
  readonly existingVacancyId?: string;

  constructor(message: string, status: number, details: ApiErrorDetails = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.existingId = details.existingId;
    this.archived = details.archived;
    this.existingVacancyId = details.existingVacancyId;
  }
}

interface ErrorPayload {
  error?: unknown;
  existingId?: unknown;
  archived?: unknown;
  existingVacancyId?: unknown;
}

export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${url}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...profileHeaders(), ...init?.headers },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ErrorPayload | null;
    const message = typeof body?.error === "string" ? body.error : `Error ${res.status}`;
    throw new ApiError(message, res.status, {
      existingId: typeof body?.existingId === "string" ? body.existingId : undefined,
      archived: typeof body?.archived === "boolean" ? body.archived : undefined,
      existingVacancyId:
        typeof body?.existingVacancyId === "string" ? body.existingVacancyId : undefined,
    });
  }
  return res.json() as Promise<T>;
}

export const json = (body: unknown) => JSON.stringify(body);
