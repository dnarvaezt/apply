import { canonicalVacancyUrl, VACANCY_MODALITIES, type VacancyModality } from "@apply/shared";
import { z } from "zod";
import { isHttpUrl } from "./http-url.ts";
import { parseAbsoluteDate } from "./posted-at.ts";

/** Campos que el usuario escribe a mano; prevalecen sobre los extraídos (REQ-005). */
export interface ManualFields {
  posterName?: string | null;
  posterTitle?: string | null;
  posterProfileUrl?: string | null;
  postedAt?: Date | null;
}

/** Lo que el usuario corrige al editar la vacante (#73, #111): campos manuales y extraídos. */
export interface VacancyChanges extends ManualFields {
  title?: string;
  company?: string;
  location?: string | null;
  seniority?: string | null;
  salary?: string | null;
  modality?: VacancyModality | null;
  sourceUrl?: string | null;
  summary?: string;
}

/** Entrada validada para el alta manual sin IA (`POST /vacancies` con `mode: "manual"`, #111). */
export interface ManualCreateVacancy extends ManualFields {
  title: string;
  company: string;
  location: string | null;
  seniority: string | null;
  salary: string | null;
  modality: VacancyModality | null;
  sourceUrl: string | null;
  language: "es" | "en";
  summary: string;
  rawText: string;
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
export type ParsedManualFields = Parsed<ManualFields>;

/** Texto recortado; vacío o `null` → `null` (borra el campo). */
const blankToNull = (text: z.ZodString) =>
  z.union([text, z.null()]).transform((v) => (v === null ? null : v.trim() || null));

const optionalText = blankToNull(z.string().max(200));

const profileUrl = blankToNull(z.string()).refine((v) => v === null || isHttpUrl(v), {
  message: "posterProfileUrl debe ser una URL http o https",
});

const sourceUrl = blankToNull(z.string().max(500))
  .refine((v) => v === null || isHttpUrl(v), {
    message: "sourceUrl debe ser una URL http o https",
  })
  .transform((v) => (v === null ? null : canonicalVacancyUrl(v)));

const modality = blankToNull(z.string()).transform((v, ctx): VacancyModality | null => {
  if (v === null) return null;
  if (!(VACANCY_MODALITIES as readonly string[]).includes(v)) {
    ctx.addIssue({ code: "custom", message: "modality debe ser remote, hybrid o onsite" });
    return null;
  }
  return v as VacancyModality;
});

const postedAt = blankToNull(z.string()).transform((v, ctx) => {
  if (v === null) return null;
  const date = parseAbsoluteDate(v);
  if (!date)
    ctx.addIssue({ code: "custom", message: "postedAt debe ser una fecha válida (AAAA-MM-DD)" });
  return date;
});

const requiredText = (message: string) => z.string().trim().min(1, message).max(200);

const manualShape = {
  posterName: optionalText.optional(),
  posterTitle: optionalText.optional(),
  posterProfileUrl: profileUrl.optional(),
  postedAt: postedAt.optional(),
};

const schema = z.object(manualShape);

const changesSchema = z.object({
  ...manualShape,
  title: requiredText("El título no puede estar vacío").optional(),
  company: requiredText("La empresa no puede estar vacía").optional(),
  location: optionalText.optional(),
  seniority: optionalText.optional(),
  salary: optionalText.optional(),
  modality: modality.optional(),
  sourceUrl: sourceUrl.optional(),
  summary: z.string().max(4000).trim().optional(),
});

const manualCreateSchema = z.object({
  ...manualShape,
  title: requiredText("El título es obligatorio"),
  company: z
    .union([z.string().max(200), z.null()])
    .optional()
    .transform((v) => (v ? v.trim() : "")),
  location: optionalText.optional().default(null),
  seniority: optionalText.optional().default(null),
  salary: optionalText.optional().default(null),
  modality: modality.optional().default(null),
  sourceUrl: sourceUrl.optional().default(null),
  language: z.enum(["es", "en"]).optional().default("es"),
  summary: z.string().max(4000).trim().optional().default(""),
  rawText: z.string().max(20000).trim().optional().default(""),
});

function parseWith<T>(target: z.ZodType<T>, input: unknown): Parsed<T> {
  const parsed = target.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Campos inválidos" };
  }
  return { ok: true, value: parsed.data };
}

/** Valida y normaliza los campos manuales; los ausentes quedan fuera (no se tocan). */
export function parseManualFields(input: unknown): ParsedManualFields {
  return parseWith(schema, input);
}

/** Valida la edición de la vacante (`PATCH`): campos manuales más título, empresa, salario, modalidad, URL y resumen. */
export function parseVacancyChanges(input: unknown): Parsed<VacancyChanges> {
  return parseWith(changesSchema, input);
}

/** Validador separado para el alta manual sin IA (`POST /vacancies` con `mode: "manual"`, #111). */
export function parseManualCreateVacancy(input: unknown): Parsed<ManualCreateVacancy> {
  return parseWith(manualCreateSchema, input);
}
