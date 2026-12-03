import { describe, expect, it } from "vitest";
import { parseCompanyListQuery, parseCreateCompany, parseUpdateCompany } from "./fields.ts";

describe("parseCompanyListQuery (REQ-002)", () => {
  it("usa archived=active y q=null por defecto cuando no llegan parámetros", () => {
    expect(parseCompanyListQuery({})).toEqual({
      ok: true,
      value: { archived: "active", q: null },
    });
  });

  it.each(["active", "archived", "all"] as const)("acepta archived=%s", (archived) => {
    expect(parseCompanyListQuery({ archived })).toEqual({
      ok: true,
      value: { archived, q: null },
    });
  });

  it.each(["", " ", "true", "false", "ACTIVE", "deleted"])(
    "rechaza archived inválido: %j",
    (archived) => {
      expect(parseCompanyListQuery({ archived })).toEqual({
        ok: false,
        error: "El parámetro archived debe ser active, archived o all",
      });
    },
  );

  it("recorta q y convierte cadena vacía o de espacios en null", () => {
    expect(parseCompanyListQuery({ q: "  fintech  " })).toEqual({
      ok: true,
      value: { archived: "active", q: "fintech" },
    });
    expect(parseCompanyListQuery({ q: "" })).toEqual({
      ok: true,
      value: { archived: "active", q: null },
    });
    expect(parseCompanyListQuery({ q: "   \t " })).toEqual({
      ok: true,
      value: { archived: "active", q: null },
    });
  });
});

describe("parseCreateCompany (REQ-003)", () => {
  it("acepta solo name y deja opcionales en null", () => {
    expect(parseCreateCompany({ name: "  ACME S.A.  " })).toEqual({
      ok: true,
      value: {
        name: "ACME S.A.",
        sector: null,
        location: null,
        websiteUrl: null,
        notes: null,
      },
    });
  });

  it("recorta todos los campos y normaliza blancos o null a null", () => {
    expect(
      parseCreateCompany({
        name: " Globex ",
        sector: "  Fintech ",
        location: "  Bogotá  ",
        websiteUrl: " https://globex.example/about ",
        notes: "  Buena cultura  ",
      }),
    ).toEqual({
      ok: true,
      value: {
        name: "Globex",
        sector: "Fintech",
        location: "Bogotá",
        websiteUrl: "https://globex.example/about",
        notes: "Buena cultura",
      },
    });

    expect(
      parseCreateCompany({
        name: "Globex",
        sector: "   ",
        location: "",
        websiteUrl: "  ",
        notes: null,
      }),
    ).toEqual({
      ok: true,
      value: {
        name: "Globex",
        sector: null,
        location: null,
        websiteUrl: null,
        notes: null,
      },
    });
  });

  it("acepta websiteUrl con http y https", () => {
    expect(parseCreateCompany({ name: "Acme", websiteUrl: "http://acme.example" })).toEqual({
      ok: true,
      value: {
        name: "Acme",
        sector: null,
        location: null,
        websiteUrl: "http://acme.example",
        notes: null,
      },
    });
    expect(parseCreateCompany({ name: "Acme", websiteUrl: "https://acme.example" })).toEqual({
      ok: true,
      value: {
        name: "Acme",
        sector: null,
        location: null,
        websiteUrl: "https://acme.example",
        notes: null,
      },
    });
  });

  it.each([
    [{}],
    [{ name: "" }],
    [{ name: "   \t\n " }],
    [{ name: null }],
    [{ name: 123 }],
    [null],
    ["texto"],
    [[]],
  ])("rechaza entrada sin nombre válido: %j", (input) => {
    const result = parseCreateCompany(input);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.length).toBeGreaterThan(0);
  });

  it("devuelve el mensaje específico cuando name está vacío o es de solo espacios", () => {
    expect(parseCreateCompany({ name: "   " })).toEqual({
      ok: false,
      error: "El nombre de la empresa es obligatorio",
    });
  });

  it.each([
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "data:text/html,<script>1</script>",
    "file:///etc/passwd",
    "ftp://acme.example",
    "mailto:info@acme.example",
    "acme.example",
    "//acme.example",
  ])("rechaza websiteUrl no http/https: %s", (websiteUrl) => {
    expect(parseCreateCompany({ name: "Acme", websiteUrl })).toEqual({
      ok: false,
      error: "websiteUrl debe ser una URL http o https",
    });
  });

  it("valida longitudes máximas exactas de los campos", () => {
    expect(parseCreateCompany({ name: "a".repeat(200) }).ok).toBe(true);
    expect(parseCreateCompany({ name: "a".repeat(201) }).ok).toBe(false);

    expect(parseCreateCompany({ name: "Acme", sector: "a".repeat(200) }).ok).toBe(true);
    expect(parseCreateCompany({ name: "Acme", sector: "a".repeat(201) }).ok).toBe(false);

    expect(parseCreateCompany({ name: "Acme", location: "a".repeat(200) }).ok).toBe(true);
    expect(parseCreateCompany({ name: "Acme", location: "a".repeat(201) }).ok).toBe(false);

    const baseUrl = "https://a.co/";
    expect(
      parseCreateCompany({
        name: "Acme",
        websiteUrl: baseUrl + "x".repeat(500 - baseUrl.length),
      }).ok,
    ).toBe(true);
    expect(
      parseCreateCompany({
        name: "Acme",
        websiteUrl: baseUrl + "x".repeat(501 - baseUrl.length),
      }).ok,
    ).toBe(false);

    expect(parseCreateCompany({ name: "Acme", notes: "a".repeat(4000) }).ok).toBe(true);
    expect(parseCreateCompany({ name: "Acme", notes: "a".repeat(4001) }).ok).toBe(false);
  });

  it("rechaza tipos incorrectos en campos opcionales", () => {
    expect(parseCreateCompany({ name: "Acme", sector: 42 }).ok).toBe(false);
    expect(parseCreateCompany({ name: "Acme", location: true }).ok).toBe(false);
    expect(parseCreateCompany({ name: "Acme", websiteUrl: 100 }).ok).toBe(false);
    expect(parseCreateCompany({ name: "Acme", notes: {} }).ok).toBe(false);
  });
});

describe("parseUpdateCompany (REQ-005)", () => {
  it("acepta objeto vacío sin marcar campos para modificar", () => {
    expect(parseUpdateCompany({})).toEqual({ ok: true, value: {} });
  });

  it("conserva únicamente los campos enviados y recorta textos", () => {
    expect(
      parseUpdateCompany({
        name: "  Nuevo Nombre  ",
        sector: "  SaaS  ",
      }),
    ).toEqual({
      ok: true,
      value: {
        name: "Nuevo Nombre",
        sector: "SaaS",
      },
    });
  });

  it("limpia campos opcionales cuando llegan vacíos, solo espacios o null", () => {
    expect(
      parseUpdateCompany({
        sector: "",
        location: "   ",
        websiteUrl: null,
        notes: "  ",
      }),
    ).toEqual({
      ok: true,
      value: {
        sector: null,
        location: null,
        websiteUrl: null,
        notes: null,
      },
    });
  });

  it("rechaza name vacío, solo espacios o null", () => {
    expect(parseUpdateCompany({ name: "" })).toEqual({
      ok: false,
      error: "El nombre de la empresa no puede estar vacío",
    });
    expect(parseUpdateCompany({ name: "   " })).toEqual({
      ok: false,
      error: "El nombre de la empresa no puede estar vacío",
    });
    expect(parseUpdateCompany({ name: null }).ok).toBe(false);
  });

  it("rechaza websiteUrl inválida y acepta http/https", () => {
    expect(parseUpdateCompany({ websiteUrl: "javascript:alert(1)" })).toEqual({
      ok: false,
      error: "websiteUrl debe ser una URL http o https",
    });
    expect(parseUpdateCompany({ websiteUrl: "https://acme.example/careers" })).toEqual({
      ok: true,
      value: { websiteUrl: "https://acme.example/careers" },
    });
  });

  it("rechaza cuerpos no objeto y longitudes fuera de rango", () => {
    expect(parseUpdateCompany(null).ok).toBe(false);
    expect(parseUpdateCompany("texto").ok).toBe(false);
    expect(parseUpdateCompany({ name: "a".repeat(201) }).ok).toBe(false);
    expect(parseUpdateCompany({ name: "a".repeat(200) }).ok).toBe(true);
    expect(parseUpdateCompany({ notes: "a".repeat(4001) }).ok).toBe(false);
    expect(parseUpdateCompany({ notes: "a".repeat(4000) }).ok).toBe(true);
  });
});
