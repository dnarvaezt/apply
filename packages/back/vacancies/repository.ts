import type { Vacancy, VacancyModality } from "@apply/shared";
import { and, asc, desc, eq, isNotNull, isNull, ne, type SQL, sql } from "drizzle-orm";
import { companies, cvs, matchReports, platforms, vacancies } from "#db";
import { type UpsertCompanyOptions, upsertCompany } from "../companies/repository.ts";
import type { Db, Executor } from "../db.ts";
import { formatId, parseId } from "../ids.ts";
import { isPgUniqueViolation } from "../pg-errors.ts";
import { resolveDefaultProfileId } from "../profiles/repository.ts";
import { DEFAULT_VACANCY_LIST_FILTER, type VacancyListFilter } from "./list-query.ts";
import type { VacancyChanges } from "./manual-fields.ts";
import { resolvePostedAt } from "./posted-at.ts";
import { vacancySource } from "./source.ts";

/** `fromImage` y `manual` solo deciden la columna `source`: no forman parte del contrato `Vacancy`. */
export type NewVacancy = Omit<
  Vacancy,
  | "id"
  | "createdAt"
  | "status"
  | "discardReason"
  | "companyId"
  | "archivedAt"
  | "salary"
  | "modality"
> & {
  manual?: boolean;
  fromImage?: boolean;
  salary?: string | null;
  modality?: VacancyModality | null;
};

const SOURCE_URL_UNIQUE_CONSTRAINT = "vacancies_profile_source_url_uq";

/** Colisión de `sourceUrl` con otra vacante activa del mismo perfil (`vacancies_profile_source_url_uq`). */
export class VacancyUrlConflictError extends Error {
  readonly existingVacancyId: string;
  constructor(existingVacancyId: string) {
    super("Ya hay una vacante activa con la misma URL en este perfil");
    this.name = "VacancyUrlConflictError";
    this.existingVacancyId = existingVacancyId;
  }
}

export type VacancyUnarchiveResult =
  | { status: "ok"; vacancy: Vacancy }
  | { status: "not_found" }
  | { status: "conflict"; existingVacancyId: string };

const ARCHIVED_CONDITION: Record<VacancyListFilter["archived"], SQL | undefined> = {
  active: isNull(vacancies.archivedAt),
  archived: isNotNull(vacancies.archivedAt),
  all: undefined,
};

const NEWEST_FIRST = [desc(vacancies.createdAt), desc(vacancies.id)];

/** `status` es un enum de Postgres declarado en el orden del flujo: ordenarlo sigue el proceso. */
const ORDER_BY: Record<VacancyListFilter["sort"], SQL[]> = {
  recent: NEWEST_FIRST,
  oldest: [asc(vacancies.createdAt), asc(vacancies.id)],
  company: [sql`lower(${companies.name}) ASC NULLS LAST`, ...NEWEST_FIRST],
  title: [sql`lower(${vacancies.title}) ASC`, ...NEWEST_FIRST],
  status: [asc(vacancies.status), ...NEWEST_FIRST],
};

const columns = {
  id: vacancies.id,
  createdAt: vacancies.createdAt,
  sourceUrl: vacancies.sourceUrl,
  rawText: vacancies.description,
  title: vacancies.title,
  companyId: vacancies.companyId,
  company: companies.name,
  location: vacancies.location,
  seniority: vacancies.seniority,
  salary: vacancies.salary,
  modality: vacancies.modality,
  language: vacancies.language,
  summary: vacancies.summary,
  mustHave: vacancies.mustHave,
  niceToHave: vacancies.niceToHave,
  responsibilities: vacancies.responsibilities,
  keywords: vacancies.keywords,
  platform: platforms.slug,
  posterName: vacancies.posterName,
  posterTitle: vacancies.posterTitle,
  posterProfileUrl: vacancies.posterProfileUrl,
  postedAt: vacancies.postedAt,
  postedAtPrecision: vacancies.postedAtPrecision,
  status: vacancies.status,
  discardReason: vacancies.discardReason,
  archivedAt: vacancies.archivedAt,
};

type Row = {
  [K in keyof typeof columns]: (typeof columns)[K]["_"]["data"] | null;
};

function toVacancy(row: Row): Vacancy {
  return {
    id: formatId(row.id as number),
    createdAt: (row.createdAt as Date).toISOString(),
    sourceUrl: row.sourceUrl,
    rawText: row.rawText ?? "",
    title: row.title as string,
    companyId: row.companyId !== null ? formatId(row.companyId) : null,
    company: row.company ?? "",
    location: row.location,
    seniority: row.seniority,
    salary: row.salary,
    modality: row.modality,
    language: row.language as Vacancy["language"],
    summary: row.summary as string,
    mustHave: row.mustHave as string[],
    niceToHave: row.niceToHave as string[],
    responsibilities: row.responsibilities as string[],
    keywords: row.keywords as string[],
    platform: row.platform as string,
    posterName: row.posterName,
    posterTitle: row.posterTitle,
    posterProfileUrl: row.posterProfileUrl,
    postedAt: row.postedAt ? row.postedAt.toISOString() : null,
    postedAtPrecision: row.postedAtPrecision as Vacancy["postedAtPrecision"],
    status: row.status as Vacancy["status"],
    discardReason: row.discardReason,
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
  };
}

async function toRow(
  tx: Executor,
  input: NewVacancy,
  profileId: number,
  createdAt: Date,
  companyOptions?: UpsertCompanyOptions,
): Promise<typeof vacancies.$inferInsert> {
  const [platform] = await tx
    .select({ id: platforms.id })
    .from(platforms)
    .where(eq(platforms.slug, input.platform));
  if (!platform) {
    throw new Error(`Falta la plataforma '${input.platform}'; corre \`npm run db:migrate\``);
  }
  return {
    profileId,
    platformId: platform.id,
    source: vacancySource(input),
    sourceUrl: input.sourceUrl,
    companyId: await upsertCompany(tx, input.company, profileId, companyOptions),
    title: input.title,
    description: input.rawText,
    location: input.location,
    seniority: input.seniority,
    salary: input.salary ?? null,
    modality: input.modality ?? null,
    language: input.language,
    summary: input.summary,
    mustHave: input.mustHave,
    niceToHave: input.niceToHave,
    responsibilities: input.responsibilities,
    keywords: input.keywords,
    posterName: input.posterName,
    posterTitle: input.posterTitle,
    posterProfileUrl: input.posterProfileUrl,
    postedAt: input.postedAt ? new Date(input.postedAt) : null,
    postedAtPrecision: input.postedAtPrecision,
    createdAt,
  };
}

export function createVacanciesRepository(db: Db) {
  const select = () =>
    db
      .select(columns)
      .from(vacancies)
      .leftJoin(companies, eq(vacancies.companyId, companies.id))
      .leftJoin(platforms, eq(vacancies.platformId, platforms.id));

  async function get(id: string, profileId: number): Promise<Vacancy | null> {
    const numeric = parseId(id);
    if (numeric === null) return null;
    const [row] = await select().where(
      and(eq(vacancies.id, numeric), eq(vacancies.profileId, profileId)),
    );
    return row ? toVacancy(row) : null;
  }

  /** Vacante activa del perfil con la misma `sourceUrl`, opcionalmente excluyendo `excludeId`. */
  async function findActiveByUrl(
    sourceUrl: string,
    profileId: number,
    excludeId?: number,
  ): Promise<number | null> {
    const conditions = [
      eq(vacancies.profileId, profileId),
      eq(vacancies.sourceUrl, sourceUrl),
      isNull(vacancies.archivedAt),
    ];
    if (excludeId !== undefined) conditions.push(ne(vacancies.id, excludeId));
    const [existing] = await db
      .select({ id: vacancies.id })
      .from(vacancies)
      .where(and(...conditions))
      .limit(1);
    return existing?.id ?? null;
  }

  /** Vacante activa del perfil, distinta de `id`, que comparte la URL de `id`. */
  async function findActiveWithSameUrl(id: number, profileId: number): Promise<number | null> {
    const [archived] = await db
      .select({ sourceUrl: vacancies.sourceUrl })
      .from(vacancies)
      .where(and(eq(vacancies.id, id), eq(vacancies.profileId, profileId)));
    if (!archived?.sourceUrl) return null;
    return findActiveByUrl(archived.sourceUrl, profileId, id);
  }

  return {
    get,

    /** Vacantes del perfil filtradas por archivado y empresa (#110); por defecto activas y recientes. */
    async list(
      profileId: number,
      filter: VacancyListFilter = DEFAULT_VACANCY_LIST_FILTER,
    ): Promise<Vacancy[]> {
      const conditions = [eq(vacancies.profileId, profileId), ARCHIVED_CONDITION[filter.archived]];
      if (filter.companyId !== null) conditions.push(eq(vacancies.companyId, filter.companyId));
      const rows = await select()
        .where(and(...conditions))
        .orderBy(...ORDER_BY[filter.sort]);
      return rows.map(toVacancy);
    },

    /** `createdAt` es también la referencia de las fechas relativas (REQ-002). */
    async create(input: NewVacancy, profileId: number, createdAt = new Date()): Promise<Vacancy> {
      let id: number;
      try {
        id = await db.transaction(async (tx) => {
          const [row] = await tx
            .insert(vacancies)
            .values(await toRow(tx, input, profileId, createdAt))
            .returning({ id: vacancies.id });
          if (!row) throw new Error("No se pudo guardar la vacante");
          return row.id;
        });
      } catch (err) {
        if (input.sourceUrl && isPgUniqueViolation(err, SOURCE_URL_UNIQUE_CONSTRAINT)) {
          const existingId = await findActiveByUrl(input.sourceUrl, profileId);
          if (existingId !== null) throw new VacancyUrlConflictError(formatId(existingId));
        }
        throw err;
      }
      const created = await get(formatId(id), profileId);
      if (!created) throw new Error("No se pudo leer la vacante guardada");
      return created;
    },

    /**
     * Inserta una vacante de `data/` con su id viejo (#14). `skipped` si ese id ya se importó o
     * si colisiona con una `sourceUrl` activa del perfil (#111 REQ-005). No reactiva empresas archivadas.
     */
    async importLegacy(
      legacyId: string,
      input: NewVacancy,
      createdAt: Date,
      profileId?: number,
    ): Promise<"imported" | "skipped"> {
      try {
        return await db.transaction(async (tx) => {
          const resolvedProfileId = profileId ?? (await resolveDefaultProfileId(tx));
          const rows = await tx
            .insert(vacancies)
            .values({
              ...(await toRow(tx, input, resolvedProfileId, createdAt, { reactivate: false })),
              legacyId,
            })
            .onConflictDoNothing({ target: vacancies.legacyId })
            .returning({ id: vacancies.id });
          return rows.length > 0 ? "imported" : "skipped";
        });
      } catch (err) {
        if (isPgUniqueViolation(err, SOURCE_URL_UNIQUE_CONSTRAINT)) return "skipped";
        throw err;
      }
    },

    /**
     * Aplica las correcciones manuales (REQ-005, #73, #111) dentro de una transacción atómica;
     * `null` si la vacante no existe en el perfil. Lanza `VacancyUrlConflictError` ante `23505`.
     */
    async update(id: string, fields: VacancyChanges, profileId: number): Promise<Vacancy | null> {
      const numeric = parseId(id);
      if (numeric === null) return null;
      const { postedAt, company, ...rest } = fields;
      let owned = false;
      try {
        owned = await db.transaction(async (tx) => {
          const [existing] = await tx
            .select({ id: vacancies.id })
            .from(vacancies)
            .where(and(eq(vacancies.id, numeric), eq(vacancies.profileId, profileId)));
          if (!existing) return false;
          const changes: Partial<typeof vacancies.$inferInsert> = { ...rest };
          if (company !== undefined)
            changes.companyId = await upsertCompany(tx, company, profileId);
          if (postedAt !== undefined) {
            const resolved = resolvePostedAt({ manual: postedAt }, new Date());
            changes.postedAt = resolved.postedAt;
            changes.postedAtPrecision = resolved.precision;
          }
          if (Object.keys(changes).length === 0) return true;
          await tx
            .update(vacancies)
            .set(changes)
            .where(and(eq(vacancies.id, numeric), eq(vacancies.profileId, profileId)));
          return true;
        });
      } catch (err) {
        if (fields.sourceUrl && isPgUniqueViolation(err, SOURCE_URL_UNIQUE_CONSTRAINT)) {
          const existingId = await findActiveByUrl(fields.sourceUrl, profileId, numeric);
          if (existingId !== null) throw new VacancyUrlConflictError(formatId(existingId));
        }
        throw err;
      }
      return owned ? get(id, profileId) : null;
    },

    /**
     * Borra la vacante dentro del perfil, sus informes de match y su proceso (historial y contactos
     * vinculados, en cascada); los CVs sobreviven con `vacancy_id` nulo. Devuelve `true` solo si
     * eliminó una vacante perteneciente al perfil.
     */
    async remove(id: string, profileId: number): Promise<boolean> {
      const numeric = parseId(id);
      if (numeric === null) return false;
      return db.transaction(async (tx) => {
        const [owned] = await tx
          .select({ id: vacancies.id })
          .from(vacancies)
          .where(and(eq(vacancies.id, numeric), eq(vacancies.profileId, profileId)));
        if (!owned) return false;
        await tx.delete(matchReports).where(eq(matchReports.vacancyId, numeric));
        await tx.update(cvs).set({ vacancyId: null }).where(eq(cvs.vacancyId, numeric));
        await tx
          .delete(vacancies)
          .where(and(eq(vacancies.id, numeric), eq(vacancies.profileId, profileId)));
        return true;
      });
    },

    /**
     * Archiva la vacante del perfil sin tocar su proceso, postulaciones ni métricas (#110).
     * Idempotente: `COALESCE` conserva la primera fecha. `null` si no pertenece al perfil.
     */
    async archive(id: string, profileId: number): Promise<Vacancy | null> {
      const numeric = parseId(id);
      if (numeric === null) return null;
      const [updated] = await db
        .update(vacancies)
        .set({ archivedAt: sql`COALESCE(${vacancies.archivedAt}, NOW())` })
        .where(and(eq(vacancies.id, numeric), eq(vacancies.profileId, profileId)))
        .returning({ id: vacancies.id });
      return updated ? get(id, profileId) : null;
    },

    /**
     * Restaura la vacante del perfil. Si otra vacante activa ya usa su URL, el índice único
     * parcial rechaza el UPDATE (`23505`): se captura fuera de transacción, así la consulta de la
     * vacante existente no corre sobre una transacción abortada.
     */
    async unarchive(id: string, profileId: number): Promise<VacancyUnarchiveResult> {
      const numeric = parseId(id);
      if (numeric === null) return { status: "not_found" };
      try {
        const [updated] = await db
          .update(vacancies)
          .set({ archivedAt: null })
          .where(and(eq(vacancies.id, numeric), eq(vacancies.profileId, profileId)))
          .returning({ id: vacancies.id });
        if (!updated) return { status: "not_found" };
      } catch (err) {
        if (!isPgUniqueViolation(err, SOURCE_URL_UNIQUE_CONSTRAINT)) throw err;
        const existingId = await findActiveWithSameUrl(numeric, profileId);
        if (existingId === null) throw err;
        return { status: "conflict", existingVacancyId: formatId(existingId) };
      }
      const vacancy = await get(id, profileId);
      return vacancy ? { status: "ok", vacancy } : { status: "not_found" };
    },
  };
}

export type VacanciesRepository = ReturnType<typeof createVacanciesRepository>;
