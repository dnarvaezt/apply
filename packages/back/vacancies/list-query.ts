import {
  VACANCY_ARCHIVED_FILTERS,
  VACANCY_SORTS,
  type VacancyArchivedFilter,
  type VacancySort,
} from "@apply/shared";
import { parseId } from "../ids.ts";

/** Query de `GET /vacancies` ya validada; `companyId` queda como id numérico de la base. */
export interface VacancyListFilter {
  archived: VacancyArchivedFilter;
  sort: VacancySort;
  companyId: number | null;
}

export const DEFAULT_VACANCY_LIST_FILTER: VacancyListFilter = {
  archived: "active",
  sort: "recent",
  companyId: null,
};

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

function isOneOf<T extends string>(options: readonly T[], value: string): value is T {
  return (options as readonly string[]).includes(value);
}

/** Valida `archived`, `sort` y `companyId` (#110 REQ-001); un parámetro ausente toma su default. */
export function parseVacancyListQuery(raw: {
  archived?: string;
  sort?: string;
  companyId?: string;
}): Parsed<VacancyListFilter> {
  const { archived = "active", sort = "recent", companyId } = raw;
  if (!isOneOf(VACANCY_ARCHIVED_FILTERS, archived)) {
    return { ok: false, error: "El parámetro archived debe ser active, archived o all" };
  }
  if (!isOneOf(VACANCY_SORTS, sort)) {
    return {
      ok: false,
      error: "El parámetro sort debe ser recent, oldest, company, title o status",
    };
  }
  const numericCompanyId = companyId === undefined ? null : parseId(companyId);
  if (companyId !== undefined && numericCompanyId === null) {
    return { ok: false, error: "El parámetro companyId debe ser un id válido" };
  }
  return { ok: true, value: { archived, sort, companyId: numericCompanyId } };
}
