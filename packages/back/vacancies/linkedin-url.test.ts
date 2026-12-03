import { canonicalVacancyUrl } from "@apply/shared";
import { describe, expect, it } from "vitest";
import { canonicalVacancyUrl as backCanonicalVacancyUrl } from "./linkedin-url.ts";

describe("canonicalVacancyUrl (#71, #107 AC-010)", () => {
  it("re-exporta desde backend exactamente la función de @apply/shared", () => {
    expect(backCanonicalVacancyUrl).toBe(canonicalVacancyUrl);
  });

  it("convierte una búsqueda de LinkedIn con currentJobId en la vista de esa vacante", () => {
    expect(
      canonicalVacancyUrl(
        "https://www.linkedin.com/jobs/search-results/?currentJobId=4495320408&eBP=Cw&keywords=x&geoId=1%2C2",
      ),
    ).toBe("https://www.linkedin.com/jobs/view/4495320408/");
    expect(
      canonicalVacancyUrl("https://co.linkedin.com/jobs/collections/recommended/?currentJobId=7"),
    ).toBe("https://www.linkedin.com/jobs/view/7/");
    expect(canonicalVacancyUrl("https://linkedin.com/jobs/search/?currentJobId=42")).toBe(
      "https://www.linkedin.com/jobs/view/42/",
    );
  });

  it("deja igual otras URLs, un currentJobId ausente o no numérico y lo que no es URL", () => {
    for (const url of [
      "https://www.linkedin.com/jobs/view/4495320408/",
      "https://www.linkedin.com/jobs/search/?currentJobId=",
      "https://jobs.example.com/?currentJobId=42",
      "https://evil-linkedin.com/jobs/?currentJobId=42",
      "https://www.linkedin.com/jobs/search/?currentJobId=abc",
      "https://www.linkedin.com/jobs/search/?currentJobId=123abc",
      "https://www.linkedin.com/jobs/search/?currentJobId=abc123",
      "no es url",
    ]) {
      expect(canonicalVacancyUrl(url)).toBe(url);
    }
  });
});
