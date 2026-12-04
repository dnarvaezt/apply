import { describe, expect, it } from "vitest";
import { parseVacancyListQuery } from "./list-query.ts";

describe("parseVacancyListQuery (#110 REQ-001)", () => {
  it("sin parámetros devuelve activas, recientes primero y sin empresa", () => {
    expect(parseVacancyListQuery({})).toEqual({
      ok: true,
      value: { archived: "active", sort: "recent", companyId: null },
    });
  });

  it.each(["active", "archived", "all"] as const)("acepta archived=%s", (archived) => {
    const parsed = parseVacancyListQuery({ archived });
    expect(parsed).toEqual({ ok: true, value: { archived, sort: "recent", companyId: null } });
  });

  it.each(["recent", "oldest", "company", "title", "status"] as const)("acepta sort=%s", (sort) => {
    const parsed = parseVacancyListQuery({ sort });
    expect(parsed).toEqual({ ok: true, value: { archived: "active", sort, companyId: null } });
  });

  it("convierte companyId a número", () => {
    expect(parseVacancyListQuery({ companyId: "42" })).toEqual({
      ok: true,
      value: { archived: "active", sort: "recent", companyId: 42 },
    });
  });

  it("rechaza un archived desconocido con su mensaje", () => {
    expect(parseVacancyListQuery({ archived: "deleted" })).toEqual({
      ok: false,
      error: "El parámetro archived debe ser active, archived o all",
    });
  });

  it("rechaza un sort desconocido con su mensaje", () => {
    expect(parseVacancyListQuery({ sort: "newest" })).toEqual({
      ok: false,
      error: "El parámetro sort debe ser recent, oldest, company, title o status",
    });
  });

  it.each(["", "abc", "0", "-1", "1.5", "99999999999"])("rechaza companyId=%j", (companyId) => {
    expect(parseVacancyListQuery({ companyId })).toEqual({
      ok: false,
      error: "El parámetro companyId debe ser un id válido",
    });
  });
});
