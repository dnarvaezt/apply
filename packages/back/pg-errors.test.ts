import { describe, expect, it } from "vitest";
import { isPgUniqueViolation } from "./pg-errors.ts";

describe("isPgUniqueViolation (AC-009)", () => {
  it("detecta código 23505 directo sin filtro de constraint", () => {
    expect(isPgUniqueViolation({ code: "23505" })).toBe(true);
    expect(isPgUniqueViolation(Object.assign(new Error("duplicate key"), { code: "23505" }))).toBe(
      true,
    );
  });

  it("verifica coincidencia de constraint_name (postgres.js) y constraint", () => {
    const pgJsErr = Object.assign(new Error("duplicate"), {
      code: "23505",
      constraint_name: "companies_profile_normalized_uq",
    });
    expect(isPgUniqueViolation(pgJsErr, "companies_profile_normalized_uq")).toBe(true);
    expect(isPgUniqueViolation(pgJsErr, "otra_constraint")).toBe(false);

    const nodePgErr = Object.assign(new Error("duplicate"), {
      code: "23505",
      constraint: "vacancies_profile_source_url_uq",
    });
    expect(isPgUniqueViolation(nodePgErr, "vacancies_profile_source_url_uq")).toBe(true);
    expect(isPgUniqueViolation(nodePgErr, "otra_constraint")).toBe(false);
  });

  it("recorre la cadena .cause en uno o varios niveles", () => {
    const root = Object.assign(new Error("duplicate"), {
      code: "23505",
      constraint_name: "vacancies_profile_source_url_uq",
    });
    const drizzleErr = new Error("Failed query", { cause: root });
    const serviceErr = new Error("Service failure", { cause: drizzleErr });

    expect(isPgUniqueViolation(drizzleErr)).toBe(true);
    expect(isPgUniqueViolation(drizzleErr, "vacancies_profile_source_url_uq")).toBe(true);
    expect(isPgUniqueViolation(serviceErr, "vacancies_profile_source_url_uq")).toBe(true);
    expect(isPgUniqueViolation(serviceErr, "companies_profile_normalized_uq")).toBe(false);
  });

  it("devuelve false para otros códigos, errores genéricos y valores no objeto", () => {
    expect(isPgUniqueViolation({ code: "23503", constraint_name: "fk_x" })).toBe(false);
    expect(isPgUniqueViolation({ code: "23001" })).toBe(false);
    expect(isPgUniqueViolation(new Error("generic"))).toBe(false);
    expect(isPgUniqueViolation(null)).toBe(false);
    expect(isPgUniqueViolation(undefined)).toBe(false);
    expect(isPgUniqueViolation("23505")).toBe(false);
    expect(isPgUniqueViolation(23505)).toBe(false);
    expect(isPgUniqueViolation({ code: "23505" }, "missing_constraint")).toBe(false);
  });

  it("evita bucles infinitos ante cadenas .cause cíclicas", () => {
    const a: Record<string, unknown> = { code: "99999" };
    const b: Record<string, unknown> = { cause: a };
    a.cause = b;
    expect(isPgUniqueViolation(a)).toBe(false);
  });
});
