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

export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${url}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...profileHeaders(), ...init?.headers },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Error ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const json = (body: unknown) => JSON.stringify(body);
