import { z } from "zod";
import { isHttpUrl } from "../vacancies/http-url.ts";

export const COMPANY_ARCHIVED_FILTERS = ["active", "archived", "all"] as const;
export type CompanyArchivedFilter = (typeof COMPANY_ARCHIVED_FILTERS)[number];

export interface CompanyListQuery {
  archived: CompanyArchivedFilter;
  q: string | null;
}

export interface CreateCompanyInput {
  name: string;
  sector: string | null;
  location: string | null;
  websiteUrl: string | null;
  notes: string | null;
}

export interface UpdateCompanyInput {
  name?: string;
  sector?: string | null;
  location?: string | null;
  websiteUrl?: string | null;
  notes?: string | null;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** Texto ya recortado; cadena vacía o `null` quedan en `null`. */
const blankToNull = (text: z.ZodString) => z.union([text, z.null()]).transform((v) => v || null);

const optionalShortText = blankToNull(z.string().trim().max(200));
const optionalNotes = blankToNull(z.string().trim().max(4000));
const optionalWebsiteUrl = blankToNull(z.string().trim().max(500)).refine(
  (v) => v === null || isHttpUrl(v),
  { message: "websiteUrl debe ser una URL http o https" },
);

const createCompanySchema = z.object({
  name: z.string().trim().min(1, "El nombre de la empresa es obligatorio").max(200),
  sector: optionalShortText.optional().default(null),
  location: optionalShortText.optional().default(null),
  websiteUrl: optionalWebsiteUrl.optional().default(null),
  notes: optionalNotes.optional().default(null),
});

const updateCompanySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "El nombre de la empresa no puede estar vacío")
    .max(200)
    .optional(),
  sector: optionalShortText.optional(),
  location: optionalShortText.optional(),
  websiteUrl: optionalWebsiteUrl.optional(),
  notes: optionalNotes.optional(),
});

const archivedFilterSchema = z.enum(COMPANY_ARCHIVED_FILTERS, {
  message: "El parámetro archived debe ser active, archived o all",
});

function parseWith<T>(schema: z.ZodType<T>, input: unknown): Parsed<T> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Campos inválidos" };
  }
  return { ok: true, value: parsed.data };
}

/** Valida y normaliza el cuerpo de creación (`POST /api/companies`). */
export function parseCreateCompany(input: unknown): Parsed<CreateCompanyInput> {
  return parseWith(createCompanySchema, input);
}

/** Valida y normaliza el cuerpo de edición parcial (`PATCH /api/companies/:id`). */
export function parseUpdateCompany(input: unknown): Parsed<UpdateCompanyInput> {
  return parseWith(updateCompanySchema, input);
}

/** Valida y normaliza los filtros de consulta (`GET /api/companies`). */
export function parseCompanyListQuery(raw: {
  archived?: string;
  q?: string;
}): Parsed<CompanyListQuery> {
  const archived =
    raw.archived === undefined
      ? ({ ok: true, value: "active" } as const)
      : parseWith(archivedFilterSchema, raw.archived);
  if (!archived.ok) return archived;

  const trimmedQ = raw.q?.trim() ?? "";
  return {
    ok: true,
    value: {
      archived: archived.value,
      q: trimmedQ === "" ? null : trimmedQ,
    },
  };
}
