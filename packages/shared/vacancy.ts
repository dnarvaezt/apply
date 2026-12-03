import type { DiscardReason, VacancyStatus } from "./process.ts";

export const VACANCY_MODALITIES = ["remote", "hybrid", "onsite"] as const;
export type VacancyModality = (typeof VACANCY_MODALITIES)[number];

export const VACANCY_SORTS = ["newest", "oldest", "posted_desc", "company_asc"] as const;
export type VacancySort = (typeof VACANCY_SORTS)[number];

export interface Vacancy {
  id: string;
  /** Estado del proceso (#80). */
  status: VacancyStatus;
  /** Solo con `status = discarded`. */
  discardReason: DiscardReason | null;
  createdAt: string;
  sourceUrl: string | null;
  rawText: string;
  title: string;
  companyId: string | null;
  company: string;
  location: string | null;
  seniority: string | null;
  salary: string | null;
  modality: VacancyModality | null;
  language: "es" | "en";
  summary: string;
  mustHave: string[];
  niceToHave: string[];
  responsibilities: string[];
  keywords: string[];
  /** Slug de la tabla `platforms` (`linkedin`, `manual`...). */
  platform: string;
  posterName: string | null;
  posterTitle: string | null;
  /** Solo http/https; nunca se descarga. */
  posterProfileUrl: string | null;
  /** ISO 8601; `null` si no se conoce. */
  postedAt: string | null;
  postedAtPrecision: PostedAtPrecision;
  /** ISO 8601; `null` mientras la vacante está activa. */
  archivedAt: string | null;
}

/** `exact`: fecha completa; `relative`: calculada desde "hace N días"; `unknown`: sin fecha. */
export type PostedAtPrecision = "exact" | "relative" | "unknown";

/** Campos que el usuario corrige a mano (`PATCH /vacancies/:id`); `postedAt` en AAAA-MM-DD. */
export interface VacancyManualFields {
  posterName?: string | null;
  posterTitle?: string | null;
  posterProfileUrl?: string | null;
  postedAt?: string | null;
}

/** Edición de la vacante (`PATCH /vacancies/:id`, #73): campos manuales más los extraídos. */
export interface VacancyChanges extends VacancyManualFields {
  title?: string;
  company?: string;
  location?: string | null;
  seniority?: string | null;
  salary?: string | null;
  modality?: VacancyModality | null;
  sourceUrl?: string | null;
  summary?: string;
}
