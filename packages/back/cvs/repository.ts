import type { CvDoc, CvMeta } from "@apply/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import { applications, cvs, matchReports, outboundEmails, vacancies } from "#db";
import type { Db, Executor } from "../db.ts";
import { formatId, parseId } from "../ids.ts";
import { resolveDefaultProfileId } from "../profiles/repository.ts";

export interface NewCv {
  vacancyId: string | null;
  title: string;
  markdown: string;
  language: string;
}

const meta = {
  id: cvs.id,
  vacancyId: cvs.vacancyId,
  title: cvs.title,
  createdAt: cvs.createdAt,
  updatedAt: cvs.updatedAt,
};

function toMeta(row: {
  id: number;
  vacancyId: number | null;
  title: string;
  createdAt: Date;
  updatedAt: Date;
}): CvMeta {
  return {
    id: formatId(row.id),
    vacancyId: row.vacancyId === null ? null : formatId(row.vacancyId),
    title: row.title,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Borra el CV, sus informes de match y sus borradores sin postulación; las postulaciones y los
 * correos ya ligados a una postulación quedan sin CV.
 */
async function deleteCv(tx: Executor, id: number): Promise<void> {
  await tx.delete(matchReports).where(eq(matchReports.cvId, id));
  await tx.update(applications).set({ cvId: null }).where(eq(applications.cvId, id));
  await tx
    .delete(outboundEmails)
    .where(and(eq(outboundEmails.cvId, id), isNull(outboundEmails.applicationId)));
  await tx.update(outboundEmails).set({ cvId: null }).where(eq(outboundEmails.cvId, id));
  await tx.delete(cvs).where(eq(cvs.id, id));
}

export function createCvsRepository(db: Db) {
  return {
    /** Los editados más recientemente primero. */
    async list(profileId: number): Promise<CvMeta[]> {
      const rows = await db
        .select(meta)
        .from(cvs)
        .where(eq(cvs.profileId, profileId))
        .orderBy(desc(cvs.updatedAt), desc(cvs.id));
      return rows.map(toMeta);
    },

    async get(id: string, profileId: number): Promise<CvDoc | null> {
      const numeric = parseId(id);
      if (numeric === null) return null;
      const [row] = await db
        .select({ ...meta, markdown: cvs.content })
        .from(cvs)
        .where(and(eq(cvs.id, numeric), eq(cvs.profileId, profileId)));
      return row ? { ...toMeta(row), markdown: row.markdown } : null;
    },

    async create(input: NewCv, profileId: number): Promise<CvDoc> {
      const vacancyId = input.vacancyId === null ? null : parseId(input.vacancyId);
      if (input.vacancyId !== null && vacancyId === null) {
        throw new Error(`Id de vacante inválido: ${input.vacancyId}`);
      }
      const row = await db.transaction(async (tx) => {
        if (vacancyId !== null) {
          const [vacancy] = await tx
            .select({ id: vacancies.id })
            .from(vacancies)
            .where(and(eq(vacancies.id, vacancyId), eq(vacancies.profileId, profileId)));
          if (!vacancy) throw new Error("Vacante no encontrada");
        }
        const [inserted] = await tx
          .insert(cvs)
          .values({
            profileId,
            vacancyId,
            title: input.title,
            content: input.markdown,
            language: input.language,
          })
          .returning({ ...meta, markdown: cvs.content });
        return inserted;
      });
      if (!row) throw new Error("No se pudo guardar el CV");
      return { ...toMeta(row), markdown: row.markdown };
    },

    /**
     * El CV de la vacante (#76): regenerar elimina el CV actual, con su mensaje de correo, y crea
     * uno nuevo en la misma transacción, así la vacante nunca queda con dos CVs ni sin ninguno.
     */
    async saveForVacancy(input: NewCv & { vacancyId: string }, profileId: number): Promise<CvDoc> {
      const vacancyId = parseId(input.vacancyId);
      if (vacancyId === null) throw new Error(`Id de vacante inválido: ${input.vacancyId}`);
      const row = await db.transaction(async (tx) => {
        const [vacancy] = await tx
          .select({ id: vacancies.id })
          .from(vacancies)
          .where(and(eq(vacancies.id, vacancyId), eq(vacancies.profileId, profileId)));
        if (!vacancy) throw new Error("Vacante no encontrada");
        const current = await tx
          .select({ id: cvs.id })
          .from(cvs)
          .where(and(eq(cvs.vacancyId, vacancyId), eq(cvs.profileId, profileId)));
        for (const { id } of current) await deleteCv(tx, id);
        const [inserted] = await tx
          .insert(cvs)
          .values({
            profileId,
            vacancyId,
            title: input.title,
            content: input.markdown,
            language: input.language,
          })
          .returning({ ...meta, markdown: cvs.content });
        return inserted;
      });
      if (!row) throw new Error("No se pudo guardar el CV");
      return { ...toMeta(row), markdown: row.markdown };
    },

    /**
     * Inserta un CV de `data/` con su id viejo y sus fechas (#14). `skipped` si ese id ya se
     * importó. `vacancyLegacyId` sin vacante importada deja el CV sin vacante, como al borrarla.
     */
    async importLegacy(cv: {
      legacyId: string;
      vacancyLegacyId: string | null;
      title: string;
      markdown: string;
      createdAt: Date;
      updatedAt: Date;
    }): Promise<"imported" | "skipped"> {
      const [vacancy] =
        cv.vacancyLegacyId === null
          ? []
          : await db
              .select({ id: vacancies.id, language: vacancies.language })
              .from(vacancies)
              .where(eq(vacancies.legacyId, cv.vacancyLegacyId));
      const profileId = await resolveDefaultProfileId(db);
      const rows = await db
        .insert(cvs)
        .values({
          profileId,
          legacyId: cv.legacyId,
          vacancyId: vacancy?.id ?? null,
          title: cv.title,
          content: cv.markdown,
          // Los archivos no guardaban el idioma del CV: se hereda de su vacante.
          language: vacancy?.language ?? "es",
          createdAt: cv.createdAt,
          updatedAt: cv.updatedAt,
        })
        .onConflictDoNothing({ target: cvs.legacyId })
        .returning({ id: cvs.id });
      return rows.length > 0 ? "imported" : "skipped";
    },

    /** `null` si el CV no existe en el perfil. Un título vacío conserva el actual. */
    async update(
      id: string,
      changes: { markdown: string; title?: string },
      profileId: number,
    ): Promise<CvDoc | null> {
      const numeric = parseId(id);
      if (numeric === null) return null;
      const title = changes.title?.trim();
      const [row] = await db
        .update(cvs)
        .set({
          content: changes.markdown,
          ...(title ? { title } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(cvs.id, numeric), eq(cvs.profileId, profileId)))
        .returning({ ...meta, markdown: cvs.content });
      return row ? { ...toMeta(row), markdown: row.markdown } : null;
    },

    /** Borra el CV dentro del perfil y lo que cuelga de él (ver `deleteCv`). */
    async remove(id: string, profileId: number): Promise<boolean> {
      const numeric = parseId(id);
      if (numeric === null) return false;
      return db.transaction(async (tx) => {
        const [owned] = await tx
          .select({ id: cvs.id })
          .from(cvs)
          .where(and(eq(cvs.id, numeric), eq(cvs.profileId, profileId)));
        if (!owned) return false;
        await deleteCv(tx, numeric);
        return true;
      });
    },
  };
}

export type CvsRepository = ReturnType<typeof createCvsRepository>;
