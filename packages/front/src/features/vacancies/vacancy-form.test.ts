import { describe, expect, it } from "vitest";
import { vacancy } from "./fixtures.ts";
import {
  canSubmitSource,
  EMPTY_MANUAL_INPUT,
  findAdvisoryDuplicate,
  toVacancyChanges,
  vacancyFormFrom,
} from "./vacancy-form.ts";

describe("vacancy-form (#73, #111)", () => {
  it("rellena el formulario desde la vacante y devuelve los cambios recortados incluyendo salary, modality y sourceUrl", () => {
    const form = vacancyFormFrom(
      vacancy({
        location: null,
        salary: "USD 5k",
        modality: "hybrid",
        sourceUrl: "https://example.com/j/1",
        posterName: "Ana",
        postedAt: "2026-03-12T12:00:00.000Z",
      }),
    );
    expect(form).toMatchObject({
      title: "Ingeniera Backend",
      company: "ACME",
      location: "",
      seniority: "Senior",
      salary: "USD 5k",
      modality: "hybrid",
      sourceUrl: "https://example.com/j/1",
      summary: "Construir APIs.",
      poster: { posterName: "Ana", postedAt: "2026-03-12" },
    });
    expect(
      toVacancyChanges({
        ...form,
        title: " Lead ",
        location: " ",
        salary: " USD 6k ",
        modality: "remote",
        sourceUrl: "  ",
        summary: " Nuevo ",
      }),
    ).toEqual({
      title: "Lead",
      company: "ACME",
      location: null,
      seniority: "Senior",
      salary: "USD 6k",
      modality: "remote",
      sourceUrl: null,
      summary: "Nuevo",
      posterName: "Ana",
      posterTitle: null,
      posterProfileUrl: null,
      postedAt: "2026-03-12",
    });
  });

  it.each([
    ["text", { text: "a".repeat(79) }, false],
    ["text", { text: "a".repeat(80) }, true],
    ["url", { url: " " }, false],
    ["url", { url: "https://x.co" }, true],
    ["browser", { url: "https://x.co" }, true],
    ["image", { image: null }, false],
    ["image", { image: new File(["x"], "v.png") }, true],
    ["manual", { manual: { ...EMPTY_MANUAL_INPUT, title: "  " } }, false],
    ["manual", { manual: { ...EMPTY_MANUAL_INPUT, title: "Staff Dev" } }, true],
  ] as const)("canSubmitSource %s %o → %s", (mode, input, expected) => {
    expect(
      canSubmitSource(mode, {
        text: "",
        url: "",
        image: null,
        manual: EMPTY_MANUAL_INPUT,
        ...input,
      }),
    ).toBe(expected);
  });

  it("findAdvisoryDuplicate detecta URL canónica y (company, title) solo en vacantes activas", () => {
    const active = vacancy({
      id: "7",
      title: "Ingeniera Backend",
      company: "ACME S.A.",
      sourceUrl: "https://www.linkedin.com/jobs/view/12345/",
    });
    const archived = vacancy({
      id: "8",
      title: "Staff",
      company: "Old",
      sourceUrl: "https://example.com/old",
      archivedAt: "2026-12-01T00:00:00.000Z",
    });

    expect(
      findAdvisoryDuplicate([active, archived], {
        url: "https://www.linkedin.com/jobs/search/?currentJobId=12345&trk=abc",
      }),
    ).toEqual({ vacancy: active, reason: "url" });

    expect(
      findAdvisoryDuplicate([active, archived], {
        company: " acme s.a. ",
        title: "ingeniera backend",
      }),
    ).toEqual({ vacancy: active, reason: "company_title" });

    expect(
      findAdvisoryDuplicate([active, archived], { url: "https://example.com/old" }),
    ).toBeNull();
  });
});
