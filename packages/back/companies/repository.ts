import { sql } from "drizzle-orm";
import { companies } from "#db";
import type { Executor } from "../db.ts";
import { normalizeCompanyName } from "./normalize.ts";

export interface UpsertCompanyOptions {
  reactivate?: boolean;
}

/**
 * Devuelve el id de la empresa dentro del perfil; `null` si el nombre está vacío.
 * Una sola fila por `(profileId, normalizedName)` sin carreras; reactiva archivadas por defecto.
 */
export async function upsertCompany(
  db: Executor,
  name: string,
  profileId: number,
  options?: UpsertCompanyOptions,
): Promise<number | null> {
  const trimmed = name.trim();
  if (trimmed === "") return null;
  const reactivate = options?.reactivate ?? true;
  const [row] = await db
    .insert(companies)
    .values({
      profileId,
      name: trimmed,
      normalizedName: normalizeCompanyName(trimmed),
    })
    .onConflictDoUpdate({
      target: [companies.profileId, companies.normalizedName],
      set: reactivate
        ? { name: sql`${companies.name}`, archivedAt: null }
        : { name: sql`${companies.name}` },
    })
    .returning({ id: companies.id });
  if (!row) throw new Error("No se pudo guardar la empresa");
  return row.id;
}
