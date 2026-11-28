// @vitest-environment happy-dom
import type { MatchReport } from "@apply/shared";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MatchOverview } from "./match-overview";

afterEach(cleanup);

const VACANCY = { mustHave: ["TypeScript", "PostgreSQL"], niceToHave: ["Kubernetes"] };

const MATCH: MatchReport = {
  vacancyId: "1",
  coverage: 0.5,
  chunks: [],
  requirements: [
    {
      requirement: "TypeScript",
      kind: "must",
      score: 0.9,
      level: "fuerte",
      evidence: { file: "10-experiencia.md", heading: "Backend en Acme" },
    },
    { requirement: "PostgreSQL", kind: "must", score: 0.2, level: "débil", evidence: null },
    { requirement: "Kubernetes", kind: "nice", score: 0.2, level: "débil", evidence: null },
  ],
};

describe("MatchOverview (#94)", () => {
  it("muestra la cobertura y cuántos requisitos hay en cada nivel", () => {
    render(<MatchOverview vacancy={VACANCY} match={MATCH} matching={false} />);
    expect(screen.getByText("50%")).toBeTruthy();
    const levels = within(screen.getByRole("list", { name: "Requisitos por nivel" }))
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(levels).toEqual(["fuerte1", "parcial0", "débil2"]);
  });

  it("cada lista muestra cuántos requisitos cubre el perfil sobre el total (sin contar los débiles)", () => {
    render(<MatchOverview vacancy={VACANCY} match={MATCH} matching={false} />);
    expect(screen.getByLabelText("1 de 2 cubiertos").textContent).toBe("1/2");
    expect(screen.getByLabelText("0 de 1 cubiertos").textContent).toBe("0/1");
  });

  it("deja la evidencia de cada requisito a la vista, sin depender del cursor", () => {
    render(<MatchOverview vacancy={VACANCY} match={MATCH} matching={false} />);
    const must = within(screen.getByRole("list", { name: "Obligatorios" })).getAllByRole(
      "listitem",
    );
    expect(must[0]?.textContent).toContain("Evidencia: 10-experiencia.md › Backend en Acme");
    expect(must[1]?.textContent).toContain("Sin evidencia clara en tu perfil");
    expect(screen.queryByTitle(/Evidencia/)).toBeNull();
  });

  it("sin match calculado no muestra niveles ni evidencia", () => {
    render(<MatchOverview vacancy={VACANCY} match={null} matching />);
    expect(screen.getByText("calculando…")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Requisitos por nivel" })).toBeNull();
    expect(screen.queryByText(/Evidencia|Sin evidencia/)).toBeNull();
    expect(screen.queryByLabelText(/cubiertos/)).toBeNull();
  });
});
