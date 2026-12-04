import type {
  MatchReport,
  Vacancy,
  VacancyChanges,
  VacancyListQuery,
  VacancyManualFields,
  VacancyModality,
} from "@apply/shared";
import { json, request } from "./http.ts";

export type CreateVacancyInput =
  | ({
      text?: string;
      url?: string;
      /** Con `url`: Claude abre la página con el MCP de Chrome en vez de descargarla. */
      browser?: boolean;
      image?: { mediaType: string; data: string };
    } & VacancyManualFields)
  | ({
      mode: "manual";
      title: string;
      company?: string;
      location?: string | null;
      seniority?: string | null;
      salary?: string | null;
      modality?: VacancyModality | null;
      sourceUrl?: string | null;
      language?: "es" | "en";
      summary?: string;
      rawText?: string;
    } & VacancyManualFields);

function buildListUrl(query?: VacancyListQuery): string {
  const params = new URLSearchParams();
  if (query?.archived) params.set("archived", query.archived);
  if (query?.sort) params.set("sort", query.sort);
  if (query?.companyId) params.set("companyId", query.companyId);
  const qs = params.toString();
  return qs ? `/vacancies?${qs}` : "/vacancies";
}

export const vacanciesApi = {
  list: (query?: VacancyListQuery) => request<Vacancy[]>(buildListUrl(query)),
  get: (id: string) => request<Vacancy>(`/vacancies/${encodeURIComponent(id)}`),
  create: (input: CreateVacancyInput) =>
    request<Vacancy>("/vacancies", { method: "POST", body: json(input) }),
  /** Corrige a mano la vacante: título, empresa, resumen, poster y fecha de publicación. */
  update: (id: string, fields: VacancyChanges) =>
    request<Vacancy>(`/vacancies/${id}`, { method: "PATCH", body: json(fields) }),
  remove: (id: string) => request(`/vacancies/${id}`, { method: "DELETE" }),
  archive: (id: string) =>
    request<Vacancy>(`/vacancies/${encodeURIComponent(id)}/archive`, { method: "POST" }),
  unarchive: (id: string) =>
    request<Vacancy>(`/vacancies/${encodeURIComponent(id)}/unarchive`, { method: "POST" }),
  match: (id: string) => request<MatchReport>(`/vacancies/${id}/match`),
};
