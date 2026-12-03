import type { CreateProfileRequest, Profile } from "@apply/shared";
import { asc, desc, eq } from "drizzle-orm";
import { profiles } from "#db";
import type { Db, Executor } from "../db.ts";
import { formatId, parseId } from "../ids.ts";

type ProfileRow = typeof profiles.$inferSelect;

function toProfile(row: ProfileRow): Profile {
  return {
    id: formatId(row.id),
    name: row.name,
    isDefault: row.isDefault,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Resuelve dinámicamente el id numérico del perfil por defecto (`is_default = true`).
 * Nunca asume `id = 1`; usado por los repositorios mientras T-02/T-03 resuelven el perfil activo.
 */
export async function resolveDefaultProfileId(db: Executor): Promise<number> {
  const [row] = await db
    .select({ id: profiles.id })
    .from(profiles)
    .where(eq(profiles.isDefault, true))
    .limit(1);
  if (!row) {
    throw new Error("No existe un perfil por defecto; corre `npm run db:migrate`");
  }
  return row.id;
}

export function createProfilesRepository(db: Db) {
  return {
    /** El perfil por defecto primero; luego los demás por creación. */
    async list(): Promise<Profile[]> {
      const rows = await db
        .select()
        .from(profiles)
        .orderBy(desc(profiles.isDefault), asc(profiles.createdAt), asc(profiles.id));
      return rows.map(toProfile);
    },

    async get(id: string): Promise<Profile | null> {
      const numeric = parseId(id);
      if (numeric === null) return null;
      const [row] = await db.select().from(profiles).where(eq(profiles.id, numeric)).limit(1);
      return row ? toProfile(row) : null;
    },

    async getDefault(): Promise<Profile | null> {
      const [row] = await db.select().from(profiles).where(eq(profiles.isDefault, true)).limit(1);
      return row ? toProfile(row) : null;
    },

    async create(input: CreateProfileRequest): Promise<Profile> {
      const name = input.name.trim();
      if (name.length === 0) {
        throw new Error("El nombre del perfil es obligatorio");
      }
      const [row] = await db.insert(profiles).values({ name, isDefault: false }).returning();
      if (!row) throw new Error("No se pudo crear el perfil");
      return toProfile(row);
    },
  };
}

export type ProfilesRepository = ReturnType<typeof createProfilesRepository>;
