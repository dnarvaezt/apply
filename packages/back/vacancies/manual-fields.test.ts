import { describe, expect, it } from "vitest";
import {
  parseManualCreateVacancy,
  parseManualFields,
  parseVacancyChanges,
} from "./manual-fields.ts";

const ok = (input: unknown) => {
  const r = parseManualFields(input);
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

describe("parseManualFields (REQ-005, REQ-007)", () => {
  it("acepta el objeto vacío y deja todo sin tocar", () => {
    expect(ok({})).toEqual({});
  });

  it("recorta textos y conserva solo los campos enviados", () => {
    expect(
      ok({
        posterName: "  Ana Pérez ",
        posterTitle: " Recruiter",
        posterProfileUrl: " https://www.linkedin.com/in/ana ",
      }),
    ).toEqual({
      posterName: "Ana Pérez",
      posterTitle: "Recruiter",
      posterProfileUrl: "https://www.linkedin.com/in/ana",
    });
  });

  it("cadena vacía o null limpian el campo", () => {
    expect(
      ok({ posterName: "", posterTitle: "   ", posterProfileUrl: null, postedAt: "" }),
    ).toEqual({ posterName: null, posterTitle: null, posterProfileUrl: null, postedAt: null });
  });

  it.each([
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "data:text/html,<script>1</script>",
    "file:///etc/passwd",
    "ftp://example.com/x",
    "mailto:a@b.com",
    "no es una url",
    "//example.com/x",
  ])("rechaza posterProfileUrl %s", (url) => {
    const r = parseManualFields({ posterProfileUrl: url });
    expect(r).toEqual({ ok: false, error: "posterProfileUrl debe ser una URL http o https" });
  });

  it("acepta http y https", () => {
    expect(ok({ posterProfileUrl: "http://example.com/p" }).posterProfileUrl).toBe(
      "http://example.com/p",
    );
  });

  it("acepta fecha completa YYYY-MM-DD y ISO", () => {
    expect(ok({ postedAt: "2026-03-01" }).postedAt?.toISOString()).toBe("2026-03-01T00:00:00.000Z");
    expect(ok({ postedAt: "2026-03-01T10:30:00Z" }).postedAt?.toISOString()).toBe(
      "2026-03-01T10:30:00.000Z",
    );
  });

  it.each(["ayer", "2026-13-40", "2026-02-30", "01/03/2026", "2026-03"])(
    "rechaza postedAt %s",
    (value) => {
      expect(parseManualFields({ postedAt: value })).toEqual({
        ok: false,
        error: "postedAt debe ser una fecha válida (AAAA-MM-DD)",
      });
    },
  );

  it("rechaza tipos incorrectos y textos demasiado largos", () => {
    expect(parseManualFields({ posterName: 5 }).ok).toBe(false);
    expect(parseManualFields({ posterName: "a".repeat(201) }).ok).toBe(false);
    expect(parseManualFields({ posterName: "a".repeat(200) }).ok).toBe(true);
    expect(parseManualFields("texto").ok).toBe(false);
    expect(parseManualFields(null).ok).toBe(false);
  });
});

describe("parseVacancyChanges (#73)", () => {
  const changes = (input: unknown) => {
    const r = parseVacancyChanges(input);
    if (!r.ok) throw new Error(r.error);
    return r.value;
  };

  it("recorta título, empresa, ubicación, seniority y resumen", () => {
    expect(
      changes({
        title: " Frontend Senior ",
        company: " Nequi ",
        location: " Remoto ",
        seniority: " Senior ",
        summary: " Construir la app. ",
      }),
    ).toEqual({
      title: "Frontend Senior",
      company: "Nequi",
      location: "Remoto",
      seniority: "Senior",
      summary: "Construir la app.",
    });
  });

  it("ubicación y seniority vacías limpian el campo; el resumen queda vacío", () => {
    expect(changes({ location: " ", seniority: null, summary: "  " })).toEqual({
      location: null,
      seniority: null,
      summary: "",
    });
  });

  it.each([
    ["title", "", "El título no puede estar vacío"],
    ["company", "   ", "La empresa no puede estar vacía"],
  ])("rechaza %s vacío", (field, value, error) => {
    expect(parseVacancyChanges({ [field]: value })).toEqual({ ok: false, error });
  });

  it("rechaza un título de más de 200 caracteres y un resumen de más de 4000", () => {
    expect(parseVacancyChanges({ title: "a".repeat(201) }).ok).toBe(false);
    expect(parseVacancyChanges({ summary: "a".repeat(4001) }).ok).toBe(false);
    expect(parseVacancyChanges({ summary: "a".repeat(4000) }).ok).toBe(true);
  });

  it("incluye los campos manuales y sus validaciones", () => {
    expect(changes({ posterName: " Ana ", postedAt: "" })).toEqual({
      posterName: "Ana",
      postedAt: null,
    });
    expect(parseVacancyChanges({ posterProfileUrl: "javascript:alert(1)" }).ok).toBe(false);
  });

  it("parseManualFields no acepta título ni empresa: el alta no los sobrescribe", () => {
    expect(ok({ title: "x", company: "y", posterName: "Ana" })).toEqual({ posterName: "Ana" });
  });

  it("acepta salary, modality y normaliza sourceUrl con canonicalVacancyUrl (#111 AC-002)", () => {
    expect(
      changes({
        salary: " USD 5k - 6k ",
        modality: "remote",
        sourceUrl: " https://www.linkedin.com/jobs/search/?currentJobId=123456&trk=abc ",
      }),
    ).toEqual({
      salary: "USD 5k - 6k",
      modality: "remote",
      sourceUrl: "https://www.linkedin.com/jobs/view/123456/",
    });
    expect(changes({ salary: "  ", modality: "", sourceUrl: "" })).toEqual({
      salary: null,
      modality: null,
      sourceUrl: null,
    });
    expect(changes({ modality: null, sourceUrl: null })).toEqual({
      modality: null,
      sourceUrl: null,
    });
    expect(parseVacancyChanges({ modality: "presencial" })).toEqual({
      ok: false,
      error: "modality debe ser remote, hybrid o onsite",
    });
    expect(parseVacancyChanges({ sourceUrl: "javascript:alert(1)" })).toEqual({
      ok: false,
      error: "sourceUrl debe ser una URL http o https",
    });
  });
});

describe("parseManualCreateVacancy (#111 AC-001, AC-002)", () => {
  it("valida título obligatorio, company opcional y normaliza salary, modality y sourceUrl", () => {
    const parsed = parseManualCreateVacancy({
      mode: "manual",
      title: "  Staff Backend ",
      company: "  ",
      location: " Remoto ",
      seniority: " Senior ",
      salary: " USD 7k ",
      modality: "hybrid",
      sourceUrl: "https://www.linkedin.com/jobs/collections/?currentJobId=987654",
      language: "en",
      summary: " Diseñar plataforma. ",
      rawText: " Texto completo ",
      posterName: " Ana ",
      postedAt: "2026-04-01",
    });
    expect(parsed).toEqual({
      ok: true,
      value: {
        title: "Staff Backend",
        company: "",
        location: "Remoto",
        seniority: "Senior",
        salary: "USD 7k",
        modality: "hybrid",
        sourceUrl: "https://www.linkedin.com/jobs/view/987654/",
        language: "en",
        summary: "Diseñar plataforma.",
        rawText: "Texto completo",
        posterName: "Ana",
        postedAt: new Date("2026-04-01T00:00:00.000Z"),
      },
    });
  });

  it("aplica defaults cuando solo llega title", () => {
    expect(parseManualCreateVacancy({ mode: "manual", title: "Dev" })).toEqual({
      ok: true,
      value: {
        title: "Dev",
        company: "",
        location: null,
        seniority: null,
        salary: null,
        modality: null,
        sourceUrl: null,
        language: "es",
        summary: "",
        rawText: "",
      },
    });
  });

  it("rechaza título vacío, modalidad inválida, URL inválida e idioma inválido", () => {
    expect(parseManualCreateVacancy({ mode: "manual", title: "  " })).toEqual({
      ok: false,
      error: "El título es obligatorio",
    });
    expect(parseManualCreateVacancy({ mode: "manual", title: "Dev", modality: "invalid" })).toEqual(
      {
        ok: false,
        error: "modality debe ser remote, hybrid o onsite",
      },
    );
    expect(
      parseManualCreateVacancy({ mode: "manual", title: "Dev", sourceUrl: "ftp://x" }),
    ).toEqual({
      ok: false,
      error: "sourceUrl debe ser una URL http o https",
    });
    expect(parseManualCreateVacancy({ mode: "manual", title: "Dev", language: "fr" }).ok).toBe(
      false,
    );
  });
});
