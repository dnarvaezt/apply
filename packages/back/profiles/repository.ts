import type {
  CreateProfileRequest,
  Profile,
  ProfileSummary,
  UpdateProfileRequest,
} from "@apply/shared";
import { and, asc, count, desc, eq, ne, sql } from "drizzle-orm";
import { companies, contacts, cvs, profileChunks, profiles, vacancies } from "#db";
import type { Db, Executor } from "../db.ts";
import { formatId, parseId } from "../ids.ts";

type ProfileRow = typeof profiles.$inferSelect;

export type ProfileCountsSummary = Omit<ProfileSummary, "profileFilesCount">;

export type RemoveProfileResult =
  | { status: "not_found" }
  | { status: "last_profile" }
  | {
      status: "deleted";
      deletedId: string;
      fallbackProfileId: string;
      promotedDefaultId: string | null;
      deletedVacancyIds: string[];
    };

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

    /** Resúmenes cuantitativos de BD por perfil (vacantes, CVs, contactos y empresas). */
    async listSummaries(): Promise<ProfileCountsSummary[]> {
      const vacancyCounts = db
        .select({ profileId: vacancies.profileId, vacanciesCnt: count().as("vacancies_cnt") })
        .from(vacancies)
        .groupBy(vacancies.profileId)
        .as("vacancy_counts");

      const cvCounts = db
        .select({ profileId: cvs.profileId, cvsCnt: count().as("cvs_cnt") })
        .from(cvs)
        .groupBy(cvs.profileId)
        .as("cv_counts");

      const contactCounts = db
        .select({ profileId: contacts.profileId, contactsCnt: count().as("contacts_cnt") })
        .from(contacts)
        .groupBy(contacts.profileId)
        .as("contact_counts");

      const companyCounts = db
        .select({ profileId: companies.profileId, companiesCnt: count().as("companies_cnt") })
        .from(companies)
        .groupBy(companies.profileId)
        .as("company_counts");

      const rows = await db
        .select({
          profile: profiles,
          vacanciesCount: sql<number>`COALESCE(${vacancyCounts.vacanciesCnt}, 0)`.mapWith(Number),
          cvsCount: sql<number>`COALESCE(${cvCounts.cvsCnt}, 0)`.mapWith(Number),
          contactsCount: sql<number>`COALESCE(${contactCounts.contactsCnt}, 0)`.mapWith(Number),
          companiesCount: sql<number>`COALESCE(${companyCounts.companiesCnt}, 0)`.mapWith(Number),
        })
        .from(profiles)
        .leftJoin(vacancyCounts, eq(vacancyCounts.profileId, profiles.id))
        .leftJoin(cvCounts, eq(cvCounts.profileId, profiles.id))
        .leftJoin(contactCounts, eq(contactCounts.profileId, profiles.id))
        .leftJoin(companyCounts, eq(companyCounts.profileId, profiles.id))
        .orderBy(desc(profiles.isDefault), asc(profiles.createdAt), asc(profiles.id));

      return rows.map((row) => ({
        ...toProfile(row.profile),
        vacanciesCount: row.vacanciesCount,
        cvsCount: row.cvsCount,
        contactsCount: row.contactsCount,
        companiesCount: row.companiesCount,
      }));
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

    /**
     * Actualiza nombre y/o promueve a predeterminado en una transacción serializada sobre
     * `profiles ORDER BY id ASC FOR UPDATE`.
     */
    async update(id: string, input: UpdateProfileRequest): Promise<Profile | null> {
      const numeric = parseId(id);
      if (numeric === null) return null;

      const trimmedName = input.name !== undefined ? input.name.trim() : undefined;
      if (trimmedName !== undefined && trimmedName.length === 0) {
        throw new Error("El nombre del perfil es obligatorio");
      }
      if (trimmedName === undefined && input.isDefault !== true) {
        throw new Error("Debe indicar al menos un campo para actualizar");
      }

      return db.transaction(async (tx) => {
        const locked = await tx
          .select({ id: profiles.id })
          .from(profiles)
          .orderBy(asc(profiles.id))
          .for("update");

        if (!locked.some((row) => row.id === numeric)) {
          return null;
        }

        const now = new Date();
        if (input.isDefault === true) {
          await tx
            .update(profiles)
            .set({ isDefault: false, updatedAt: now })
            .where(and(eq(profiles.isDefault, true), ne(profiles.id, numeric)));
        }

        const [updated] = await tx
          .update(profiles)
          .set({
            ...(trimmedName !== undefined ? { name: trimmedName } : {}),
            ...(input.isDefault === true ? { isDefault: true } : {}),
            updatedAt: now,
          })
          .where(eq(profiles.id, numeric))
          .returning();

        return updated ? toProfile(updated) : null;
      });
    },

    /**
     * Purga transaccionalmente un perfil y todos sus datos dependientes en orden canónico de
     * bloqueos y borrado referencial, promoviendo el `MIN(id)` restante si el eliminado era default.
     */
    async remove(id: string): Promise<RemoveProfileResult> {
      const numeric = parseId(id);
      if (numeric === null) return { status: "not_found" };

      return db.transaction(async (tx) => {
        // 1. Advisory lock del índice RAG antes de bloquear tablas (mismo orden que profile_chunks)
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('profile_chunks'), ${numeric})`);

        // 2. Lock canónico de profiles
        const profileRows = await tx
          .select({ id: profiles.id, isDefault: profiles.isDefault })
          .from(profiles)
          .orderBy(asc(profiles.id))
          .for("update");

        const target = profileRows.find((row) => row.id === numeric);
        if (!target) return { status: "not_found" };
        if (profileRows.length <= 1) return { status: "last_profile" };

        // 3. Locks FOR UPDATE (ORDER BY id ASC) en orden canónico:
        //    profiles -> applications -> vacancies -> cvs -> contacts -> companies
        await tx.execute(sql`
          SELECT id FROM applications
          WHERE vacancy_id IN (SELECT id FROM vacancies WHERE profile_id = ${numeric})
             OR cv_id IN (SELECT id FROM cvs WHERE profile_id = ${numeric})
          ORDER BY id ASC
          FOR UPDATE
        `);

        await tx
          .select({ id: vacancies.id })
          .from(vacancies)
          .where(eq(vacancies.profileId, numeric))
          .orderBy(asc(vacancies.id))
          .for("update");

        await tx
          .select({ id: cvs.id })
          .from(cvs)
          .where(eq(cvs.profileId, numeric))
          .orderBy(asc(cvs.id))
          .for("update");

        await tx
          .select({ id: contacts.id })
          .from(contacts)
          .where(eq(contacts.profileId, numeric))
          .orderBy(asc(contacts.id))
          .for("update");

        await tx
          .select({ id: companies.id })
          .from(companies)
          .where(eq(companies.profileId, numeric))
          .orderBy(asc(companies.id))
          .for("update");

        // 4. Bypass controlado del trigger append-only de application_events solo para esta transacción
        await tx.execute(sql`SELECT set_config('apply.allow_profile_purge', 'on', true)`);

        // 5. Borrado en orden referencial estricto con predicados OR completos
        await tx.execute(sql`
          DELETE FROM outbound_emails
          WHERE cv_id IN (SELECT id FROM cvs WHERE profile_id = ${numeric})
             OR application_id IN (
               SELECT id FROM applications
               WHERE vacancy_id IN (SELECT id FROM vacancies WHERE profile_id = ${numeric})
                  OR cv_id IN (SELECT id FROM cvs WHERE profile_id = ${numeric})
             )
        `);

        await tx.execute(sql`
          DELETE FROM match_reports
          WHERE cv_id IN (SELECT id FROM cvs WHERE profile_id = ${numeric})
             OR vacancy_id IN (SELECT id FROM vacancies WHERE profile_id = ${numeric})
        `);

        await tx.execute(sql`
          DELETE FROM application_events
          WHERE application_id IN (
            SELECT id FROM applications
            WHERE vacancy_id IN (SELECT id FROM vacancies WHERE profile_id = ${numeric})
               OR cv_id IN (SELECT id FROM cvs WHERE profile_id = ${numeric})
          )
             OR contact_id IN (SELECT id FROM contacts WHERE profile_id = ${numeric})
        `);

        await tx.execute(sql`
          DELETE FROM applications
          WHERE vacancy_id IN (SELECT id FROM vacancies WHERE profile_id = ${numeric})
             OR cv_id IN (SELECT id FROM cvs WHERE profile_id = ${numeric})
        `);

        await tx.execute(sql`
          DELETE FROM vacancy_contacts
          WHERE vacancy_id IN (SELECT id FROM vacancies WHERE profile_id = ${numeric})
             OR contact_id IN (SELECT id FROM contacts WHERE profile_id = ${numeric})
        `);

        await tx.execute(sql`
          DELETE FROM cvs
          WHERE profile_id = ${numeric}
             OR vacancy_id IN (SELECT id FROM vacancies WHERE profile_id = ${numeric})
        `);

        const deletedVacancies = await tx
          .delete(vacancies)
          .where(eq(vacancies.profileId, numeric))
          .returning({ id: vacancies.id });
        const deletedVacancyIds = deletedVacancies.map((v) => formatId(v.id));

        await tx.delete(contacts).where(eq(contacts.profileId, numeric));
        await tx.delete(companies).where(eq(companies.profileId, numeric));
        await tx.delete(profileChunks).where(eq(profileChunks.profileId, numeric));
        await tx.delete(profiles).where(eq(profiles.id, numeric));

        // 6. Promoción del MIN(id) restante si el perfil eliminado era el predeterminado
        const remaining = profileRows.filter((row) => row.id !== numeric);
        let fallbackProfileId: string;
        let promotedDefaultId: string | null = null;

        if (target.isDefault) {
          const promoted = remaining[0];
          await tx
            .update(profiles)
            .set({ isDefault: true, updatedAt: new Date() })
            .where(eq(profiles.id, promoted.id));
          fallbackProfileId = formatId(promoted.id);
          promotedDefaultId = fallbackProfileId;
        } else {
          const currentDefault = remaining.find((row) => row.isDefault) ?? remaining[0];
          fallbackProfileId = formatId(currentDefault.id);
        }

        return {
          status: "deleted",
          deletedId: formatId(numeric),
          fallbackProfileId,
          promotedDefaultId,
          deletedVacancyIds,
        };
      });
    },
  };
}

export type ProfilesRepository = ReturnType<typeof createProfilesRepository>;
