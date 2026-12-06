import type { Company, CompanyDetail, CompanyWithCounts, Contact, Vacancy } from "@apply/shared"
import { and, asc, count, desc, eq, ilike, isNotNull, isNull, ne, or, sql } from "drizzle-orm"
import { companies, contacts, platforms, vacancies } from "#db"
import type { Db, Executor } from "../db.ts"
import { formatId, parseId } from "../ids.ts"
import { isPgUniqueViolation } from "../pg-errors.ts"
import type { CompanyListQuery, CreateCompanyInput, UpdateCompanyInput } from "./fields.ts"
import { normalizeCompanyName } from "./normalize.ts"

const COMPANY_UNIQUE_CONSTRAINT = "companies_profile_normalized_uq"

export interface UpsertCompanyOptions {
  reactivate?: boolean
}

export type CompanyWriteResult =
  | { status: "ok"; company: Company }
  | { status: "conflict"; existingId: string; archived: boolean }

export type CompanyUpdateResult = CompanyWriteResult | { status: "not_found" }

type CompanyRow = typeof companies.$inferSelect

function toCompany(row: CompanyRow): Company {
  return {
    id: formatId(row.id),
    name: row.name,
    websiteUrl: row.websiteUrl,
    sector: row.sector,
    location: row.location,
    notes: row.notes,
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  }
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&")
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
  const trimmed = name.trim()
  if (trimmed === "") return null
  const reactivate = options?.reactivate ?? true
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
    .returning({ id: companies.id })
  if (!row) throw new Error("No se pudo guardar la empresa")
  return row.id
}

export function createCompaniesRepository(db: Db) {
  async function findConflict(
    profileId: number,
    normalizedName: string,
    excludeId?: number,
  ): Promise<{ existingId: string; archived: boolean } | null> {
    const predicate =
      excludeId === undefined
        ? and(eq(companies.profileId, profileId), eq(companies.normalizedName, normalizedName))
        : and(
            eq(companies.profileId, profileId),
            eq(companies.normalizedName, normalizedName),
            ne(companies.id, excludeId),
          )
    const [existing] = await db
      .select({ id: companies.id, archivedAt: companies.archivedAt })
      .from(companies)
      .where(predicate)
      .limit(1)
    if (!existing) return null
    return { existingId: formatId(existing.id), archived: existing.archivedAt !== null }
  }

  return {
    /** Lista empresas del perfil con filtros `archived`/`q` y conteos de vacantes y contactos. */
    async list(
      profileId: number,
      query: CompanyListQuery | null = null,
    ): Promise<CompanyWithCounts[]> {
      const effectiveQuery = query ?? { archived: "active", q: null }
      const vacancyCounts = db
        .select({
          companyId: vacancies.companyId,
          vacanciesCnt: count().as("vacancies_cnt"),
        })
        .from(vacancies)
        .where(and(eq(vacancies.profileId, profileId), isNotNull(vacancies.companyId)))
        .groupBy(vacancies.companyId)
        .as("vacancy_counts")

      const contactCounts = db
        .select({
          companyId: contacts.companyId,
          contactsCnt: count().as("contacts_cnt"),
        })
        .from(contacts)
        .where(and(eq(contacts.profileId, profileId), isNotNull(contacts.companyId)))
        .groupBy(contacts.companyId)
        .as("contact_counts")

      const conditions = [eq(companies.profileId, profileId)]
      if (effectiveQuery.archived === "active") conditions.push(isNull(companies.archivedAt))
      else if (effectiveQuery.archived === "archived")
        conditions.push(isNotNull(companies.archivedAt))

      if (effectiveQuery.q !== null) {
        const pattern = `%${escapeLike(effectiveQuery.q)}%`
        const searchCondition = or(
          ilike(companies.name, pattern),
          ilike(companies.sector, pattern),
          ilike(companies.location, pattern),
        )
        if (searchCondition) conditions.push(searchCondition)
      }

      const rows = await db
        .select({
          company: companies,
          vacanciesCount: sql<number>`COALESCE(${vacancyCounts.vacanciesCnt}, 0)`.mapWith(Number),
          contactsCount: sql<number>`COALESCE(${contactCounts.contactsCnt}, 0)`.mapWith(Number),
        })
        .from(companies)
        .leftJoin(vacancyCounts, eq(vacancyCounts.companyId, companies.id))
        .leftJoin(contactCounts, eq(contactCounts.companyId, companies.id))
        .where(and(...conditions))
        .orderBy(asc(companies.normalizedName), asc(companies.id))

      return rows.map((row) => ({
        ...toCompany(row.company),
        vacanciesCount: row.vacanciesCount,
        contactsCount: row.contactsCount,
      }))
    },

    /** Detalle de la empresa con vacantes y contactos del mismo perfil; `null` si no pertenece. */
    async getDetail(id: string, profileId: number): Promise<CompanyDetail | null> {
      const numeric = parseId(id)
      if (numeric === null) return null

      const [companyRow] = await db
        .select()
        .from(companies)
        .where(and(eq(companies.id, numeric), eq(companies.profileId, profileId)))
        .limit(1)
      if (!companyRow) return null

      const [vacancyRows, contactRows] = await Promise.all([
        db
          .select({
            id: vacancies.id,
            createdAt: vacancies.createdAt,
            sourceUrl: vacancies.sourceUrl,
            description: vacancies.description,
            title: vacancies.title,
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
          })
          .from(vacancies)
          .innerJoin(platforms, eq(vacancies.platformId, platforms.id))
          .where(and(eq(vacancies.companyId, numeric), eq(vacancies.profileId, profileId)))
          .orderBy(desc(vacancies.createdAt), desc(vacancies.id)),
        db
          .select({
            id: contacts.id,
            name: contacts.name,
            title: contacts.title,
            email: contacts.email,
            phone: contacts.phone,
            profileUrl: contacts.profileUrl,
            notes: contacts.notes,
            createdAt: contacts.createdAt,
          })
          .from(contacts)
          .where(and(eq(contacts.companyId, numeric), eq(contacts.profileId, profileId)))
          .orderBy(asc(contacts.createdAt), asc(contacts.id)),
      ])

      const companyId = formatId(companyRow.id)
      const companyVacancies: Vacancy[] = vacancyRows.map((row) => ({
        id: formatId(row.id),
        createdAt: row.createdAt.toISOString(),
        sourceUrl: row.sourceUrl,
        rawText: row.description ?? "",
        title: row.title,
        companyId,
        company: companyRow.name,
        location: row.location,
        seniority: row.seniority,
        salary: row.salary,
        modality: row.modality,
        language: row.language === "en" ? "en" : "es",
        summary: row.summary,
        mustHave: row.mustHave,
        niceToHave: row.niceToHave,
        responsibilities: row.responsibilities,
        keywords: row.keywords,
        platform: row.platform,
        posterName: row.posterName,
        posterTitle: row.posterTitle,
        posterProfileUrl: row.posterProfileUrl,
        postedAt: row.postedAt ? row.postedAt.toISOString() : null,
        postedAtPrecision: row.postedAtPrecision,
        status: row.status,
        discardReason: row.discardReason,
        archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
      }))

      const companyContacts: Contact[] = contactRows.map((row) => ({
        id: formatId(row.id),
        name: row.name,
        title: row.title,
        email: row.email,
        phone: row.phone,
        profileUrl: row.profileUrl,
        notes: row.notes,
        company: companyRow.name,
        createdAt: row.createdAt.toISOString(),
      }))

      return {
        ...toCompany(companyRow),
        vacancies: companyVacancies,
        contacts: companyContacts,
      }
    },

    /** Crea una empresa dentro del perfil; captura `23505` fuera de transacción abortada. */
    async create(input: CreateCompanyInput, profileId: number): Promise<CompanyWriteResult> {
      const normalizedName = normalizeCompanyName(input.name)
      try {
        const [created] = await db
          .insert(companies)
          .values({
            profileId,
            name: input.name,
            normalizedName,
            sector: input.sector,
            location: input.location,
            websiteUrl: input.websiteUrl,
            notes: input.notes,
          })
          .returning()
        if (!created) throw new Error("No se pudo crear la empresa")
        return { status: "ok", company: toCompany(created) }
      } catch (err) {
        if (isPgUniqueViolation(err, COMPANY_UNIQUE_CONSTRAINT)) {
          const conflict = await findConflict(profileId, normalizedName)
          if (conflict) return { status: "conflict", ...conflict }
        }
        throw err
      }
    },

    /** Edita campos de una empresa del perfil; captura `23505` fuera de transacción abortada. */
    async update(
      id: string,
      input: UpdateCompanyInput,
      profileId: number,
    ): Promise<CompanyUpdateResult> {
      const numeric = parseId(id)
      if (numeric === null) return { status: "not_found" }

      const changes: Partial<typeof companies.$inferInsert> = {}
      if (input.name !== undefined) {
        changes.name = input.name
        changes.normalizedName = normalizeCompanyName(input.name)
      }
      if (input.sector !== undefined) changes.sector = input.sector
      if (input.location !== undefined) changes.location = input.location
      if (input.websiteUrl !== undefined) changes.websiteUrl = input.websiteUrl
      if (input.notes !== undefined) changes.notes = input.notes

      if (Object.keys(changes).length === 0) {
        const [existing] = await db
          .select()
          .from(companies)
          .where(and(eq(companies.id, numeric), eq(companies.profileId, profileId)))
          .limit(1)
        return existing ? { status: "ok", company: toCompany(existing) } : { status: "not_found" }
      }

      try {
        const [updated] = await db
          .update(companies)
          .set(changes)
          .where(and(eq(companies.id, numeric), eq(companies.profileId, profileId)))
          .returning()
        return updated ? { status: "ok", company: toCompany(updated) } : { status: "not_found" }
      } catch (err) {
        if (
          changes.normalizedName !== undefined &&
          isPgUniqueViolation(err, COMPANY_UNIQUE_CONSTRAINT)
        ) {
          const conflict = await findConflict(profileId, changes.normalizedName, numeric)
          if (conflict) return { status: "conflict", ...conflict }
        }
        throw err
      }
    },

    /** Archiva la empresa de forma idempotente dentro del perfil (`COALESCE` preserva la fecha). */
    async archive(id: string, profileId: number): Promise<Company | null> {
      const numeric = parseId(id)
      if (numeric === null) return null
      const [updated] = await db
        .update(companies)
        .set({ archivedAt: sql`COALESCE(${companies.archivedAt}, NOW())` })
        .where(and(eq(companies.id, numeric), eq(companies.profileId, profileId)))
        .returning()
      return updated ? toCompany(updated) : null
    },

    /** Restaura una empresa archivada de forma idempotente dentro del perfil. */
    async unarchive(id: string, profileId: number): Promise<Company | null> {
      const numeric = parseId(id)
      if (numeric === null) return null
      const [updated] = await db
        .update(companies)
        .set({ archivedAt: null })
        .where(and(eq(companies.id, numeric), eq(companies.profileId, profileId)))
        .returning()
      return updated ? toCompany(updated) : null
    },
  }
}

export type CompaniesRepository = ReturnType<typeof createCompaniesRepository>
