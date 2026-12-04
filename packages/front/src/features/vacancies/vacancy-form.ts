import {
  canonicalVacancyUrl,
  type Vacancy,
  type VacancyChanges,
  type VacancyModality,
} from "@apply/shared";
import { type PosterFormValues, posterFormFrom, toManualFields } from "./poster-form";

export const MODALITY_LABEL: Record<VacancyModality, string> = {
  remote: "Remoto",
  hybrid: "Híbrido",
  onsite: "Presencial",
};

/** Valores del formulario de edición de la vacante. */
export interface VacancyFormValues {
  title: string;
  company: string;
  location: string;
  seniority: string;
  salary: string;
  modality: VacancyModality | "";
  sourceUrl: string;
  summary: string;
  poster: PosterFormValues;
}

export function vacancyFormFrom(v: Vacancy): VacancyFormValues {
  return {
    title: v.title,
    company: v.company,
    location: v.location ?? "",
    seniority: v.seniority ?? "",
    salary: v.salary ?? "",
    modality: v.modality ?? "",
    sourceUrl: v.sourceUrl ?? "",
    summary: v.summary,
    poster: posterFormFrom(v),
  };
}

/** Lo que se envía al guardar: textos recortados; campos opcionales vacíos se borran. */
export function toVacancyChanges(values: VacancyFormValues): VacancyChanges {
  return {
    title: values.title.trim(),
    company: values.company.trim(),
    location: values.location.trim() || null,
    seniority: values.seniority.trim() || null,
    salary: values.salary.trim() || null,
    modality: values.modality || null,
    sourceUrl: values.sourceUrl.trim() || null,
    summary: values.summary.trim(),
    ...toManualFields(values.poster),
  };
}

export type SourceMode = "text" | "url" | "image" | "browser" | "manual";

export interface ManualVacancyInput {
  title: string;
  company: string;
  location: string;
  seniority: string;
  salary: string;
  modality: VacancyModality | "";
  sourceUrl: string;
  summary: string;
}

export const EMPTY_MANUAL_INPUT: ManualVacancyInput = {
  title: "",
  company: "",
  location: "",
  seniority: "",
  salary: "",
  modality: "",
  sourceUrl: "",
  summary: "",
};

export interface SourceInput {
  text: string;
  url: string;
  image: File | null;
  manual: ManualVacancyInput;
}

/** Mínimo de caracteres de un texto pegado para que valga la pena analizarlo. */
const MIN_TEXT_LENGTH = 80;

const SOURCE_READY: Record<SourceMode, (input: SourceInput) => boolean> = {
  text: (i) => i.text.trim().length >= MIN_TEXT_LENGTH,
  url: (i) => i.url.trim() !== "",
  browser: (i) => i.url.trim() !== "",
  image: (i) => i.image !== null,
  manual: (i) => i.manual.title.trim() !== "",
};

/** Si la fuente elegida tiene lo necesario para crear la vacante. */
export function canSubmitSource(mode: SourceMode, input: SourceInput): boolean {
  return SOURCE_READY[mode](input);
}

const fold = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();

export interface AdvisoryDuplicate {
  vacancy: Vacancy;
  reason: "url" | "company_title";
}

/**
 * Aviso consultivo no bloqueante (#111 REQ-006): detecta duplicados contra vacantes activas del
 * perfil por URL normalizada (`canonicalVacancyUrl`) o por `(company, title)`.
 */
export function findAdvisoryDuplicate(
  vacancies: Vacancy[],
  candidate: { url?: string; company?: string; title?: string },
): AdvisoryDuplicate | null {
  const active = vacancies.filter((v) => v.archivedAt === null);
  const rawUrl = candidate.url?.trim() ?? "";
  if (rawUrl) {
    const normalizedUrl = canonicalVacancyUrl(rawUrl);
    const byUrl = active.find(
      (v) => v.sourceUrl !== null && canonicalVacancyUrl(v.sourceUrl) === normalizedUrl,
    );
    if (byUrl) return { vacancy: byUrl, reason: "url" };
  }

  const company = fold(candidate.company ?? "");
  const title = fold(candidate.title ?? "");
  if (company && title) {
    const byPair = active.find((v) => fold(v.company) === company && fold(v.title) === title);
    if (byPair) return { vacancy: byPair, reason: "company_title" };
  }

  return null;
}
