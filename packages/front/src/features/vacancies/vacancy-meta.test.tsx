// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { vacancy } from "./fixtures";
import { VacancyMeta } from "./vacancy-meta";

afterEach(cleanup);

describe("VacancyMeta (#110 AC-007)", () => {
  it("renderiza enlace a /companies/:id cuando companyId !== null", () => {
    render(<VacancyMeta vacancy={vacancy({ companyId: "42", company: "ACME S.A." })} />);
    const link = screen.getByRole("link", { name: "ACME S.A." });
    expect(link.getAttribute("href")).toBe("/companies/42");
  });

  it("renderiza texto plano sin enlace cuando companyId === null", () => {
    render(<VacancyMeta vacancy={vacancy({ companyId: null, company: "Confidencial" })} />);
    expect(screen.getByText("Confidencial")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Confidencial" })).toBeNull();
  });

  it("muestra salario y modalidad cuando están presentes (#111 AC-007)", () => {
    render(<VacancyMeta vacancy={vacancy({ salary: "USD 6k - 7k", modality: "hybrid" })} />);
    expect(screen.getByText("USD 6k - 7k")).toBeTruthy();
    expect(screen.getByText("Híbrido")).toBeTruthy();
  });
});
