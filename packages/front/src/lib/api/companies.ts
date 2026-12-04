import type {
  Company,
  CompanyDetail,
  CompanyWithCounts,
  CreateCompanyRequest,
  UpdateCompanyRequest,
  VacancyArchivedFilter,
} from "@apply/shared";
import { json, request } from "./http.ts";

export interface CompanyListQuery {
  archived?: VacancyArchivedFilter;
  q?: string;
}

function buildListUrl(query?: CompanyListQuery): string {
  const params = new URLSearchParams();
  if (query?.archived) params.set("archived", query.archived);
  const q = query?.q?.trim();
  if (q) params.set("q", q);
  const qs = params.toString();
  return qs ? `/companies?${qs}` : "/companies";
}

export const companiesApi = {
  list: (query?: CompanyListQuery) => request<CompanyWithCounts[]>(buildListUrl(query)),
  get: (id: string) => request<CompanyDetail>(`/companies/${encodeURIComponent(id)}`),
  create: (input: CreateCompanyRequest) =>
    request<Company>("/companies", { method: "POST", body: json(input) }),
  update: (id: string, input: UpdateCompanyRequest) =>
    request<Company>(`/companies/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: json(input),
    }),
  archive: (id: string) =>
    request<Company>(`/companies/${encodeURIComponent(id)}/archive`, { method: "POST" }),
  unarchive: (id: string) =>
    request<Company>(`/companies/${encodeURIComponent(id)}/unarchive`, { method: "POST" }),
};
