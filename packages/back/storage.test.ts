import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  cvPdfFilename,
  DATA_DIR,
  ensureDataDirs,
  ensureProfileDir,
  listFiles,
  mtime,
  profileDir,
  removeFile,
  safeName,
  slugify,
} from "./storage.ts";
import { PROFILE_TEMPLATES } from "./templates.ts";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "apply-storage-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("DATA_DIR", () => {
  it("resuelve a una ruta absoluta", () => {
    expect(path.isAbsolute(DATA_DIR)).toBe(true);
  });
});

describe("ensureDataDirs", () => {
  it("crea el perfil con las plantillas cuando no tiene ningún .md", async () => {
    const profile = path.join(dir, "profile");
    await ensureDataDirs(profile);
    expect(await listFiles(profile, ".md")).toEqual(Object.keys(PROFILE_TEMPLATES).sort());
    const [first, content] = Object.entries(PROFILE_TEMPLATES)[0] ?? [];
    expect(await readFile(path.join(profile, first as string), "utf8")).toBe(content);
  });

  it("no agrega plantillas ni pisa nada si el perfil ya tiene un .md", async () => {
    await writeFile(path.join(dir, "mio.md"), "# Mío");
    await ensureDataDirs(dir);
    expect(await listFiles(dir, ".md")).toEqual(["mio.md"]);
    expect(await readFile(path.join(dir, "mio.md"), "utf8")).toBe("# Mío");
  });

  it("crea también el directorio de perfiles sin requerir base de datos", async () => {
    const profile = path.join(dir, "profile");
    const profiles = path.join(dir, "profiles");
    await ensureDataDirs(profile, profiles);
    expect((await stat(profiles)).isDirectory()).toBe(true);
    expect((await stat(profile)).isDirectory()).toBe(true);
  });
});

describe("profileDir", () => {
  it("resuelve data/profiles/<profileId> para ids enteros positivos", () => {
    expect(profileDir(1, dir)).toBe(path.join(dir, "profiles", "1"));
    expect(profileDir("42", dir)).toBe(path.join(dir, "profiles", "42"));
    expect(profileDir(7)).toBe(path.join(DATA_DIR, "profiles", "7"));
  });

  it("rechaza ids inválidos o con path traversal", () => {
    for (const bad of ["", "0", "-1", "abc", "../etc", "1/2", "1..2", "01", "2147483648"]) {
      expect(() => profileDir(bad, dir), bad).toThrow("Id de perfil inválido");
    }
    expect(() => profileDir(0, dir)).toThrow("Id de perfil inválido");
    expect(() => profileDir(-5, dir)).toThrow("Id de perfil inválido");
  });
});

describe("ensureProfileDir", () => {
  it("es no-op si el directorio destino ya existe aunque esté vacío", async () => {
    const target = profileDir(1, dir);
    await mkdir(target, { recursive: true });
    const legacy = path.join(dir, "legacy");
    await mkdir(legacy, { recursive: true });
    await writeFile(path.join(legacy, "viejo.md"), "# Viejo");

    const resolved = await ensureProfileDir(1, { legacyDir: legacy, dataDir: dir });
    expect(resolved).toBe(target);
    expect(await listFiles(target, ".md")).toEqual([]);
  });

  it("es no-op si el directorio destino ya tiene archivos modificados", async () => {
    const target = profileDir(2, dir);
    await mkdir(target, { recursive: true });
    await writeFile(path.join(target, "custom.md"), "# Editado");

    const resolved = await ensureProfileDir("2", { dataDir: dir });
    expect(resolved).toBe(target);
    expect(await listFiles(target, ".md")).toEqual(["custom.md"]);
    expect(await readFile(path.join(target, "custom.md"), "utf8")).toBe("# Editado");
  });

  it("copia .md y .order.json desde legacyDir de forma no destructiva cuando el destino no existe", async () => {
    const legacy = path.join(dir, "profile");
    await mkdir(path.join(legacy, "sub"), { recursive: true });
    await writeFile(path.join(legacy, "00-resumen.md"), "# Resumen");
    await writeFile(path.join(legacy, "experiencia.md"), "# Exp");
    await writeFile(
      path.join(legacy, ".order.json"),
      '{"mode":"custom","order":["experiencia.md"]}',
    );
    await writeFile(path.join(legacy, "ignorar.txt"), "no copiar");

    const target = await ensureProfileDir(3, { legacyDir: legacy, dataDir: dir });
    expect(target).toBe(path.join(dir, "profiles", "3"));
    expect(await listFiles(target, ".md")).toEqual(["00-resumen.md", "experiencia.md"]);
    expect(await readFile(path.join(target, "00-resumen.md"), "utf8")).toBe("# Resumen");
    expect(await readFile(path.join(target, ".order.json"), "utf8")).toBe(
      '{"mode":"custom","order":["experiencia.md"]}',
    );
    await expect(stat(path.join(target, "ignorar.txt"))).rejects.toThrow();
    await expect(stat(path.join(target, "sub"))).rejects.toThrow();

    // legacyDir queda completamente intacto
    expect(await listFiles(legacy, ".md")).toEqual(["00-resumen.md", "experiencia.md"]);
    expect(await readFile(path.join(legacy, ".order.json"), "utf8")).toBe(
      '{"mode":"custom","order":["experiencia.md"]}',
    );
  });

  it("siembra PROFILE_TEMPLATES cuando el destino no existe y no se provee legacyDir", async () => {
    const target = await ensureProfileDir(4, { dataDir: dir });
    expect(target).toBe(path.join(dir, "profiles", "4"));
    expect(await listFiles(target, ".md")).toEqual(Object.keys(PROFILE_TEMPLATES).sort());
    const [first, content] = Object.entries(PROFILE_TEMPLATES)[0] ?? [];
    expect(await readFile(path.join(target, first as string), "utf8")).toBe(content);
  });

  it("siembra PROFILE_TEMPLATES cuando legacyDir no existe o está vacío", async () => {
    const missing = await ensureProfileDir(5, {
      legacyDir: path.join(dir, "no-existe"),
      dataDir: dir,
    });
    expect(await listFiles(missing, ".md")).toEqual(Object.keys(PROFILE_TEMPLATES).sort());

    const emptyLegacy = path.join(dir, "empty-legacy");
    await mkdir(emptyLegacy, { recursive: true });
    await writeFile(path.join(emptyLegacy, "notas.txt"), "ignorado");
    const fromEmpty = await ensureProfileDir(6, { legacyDir: emptyLegacy, dataDir: dir });
    expect(await listFiles(fromEmpty, ".md")).toEqual(Object.keys(PROFILE_TEMPLATES).sort());
  });

  it("rechaza ids inválidos sin crear directorios", async () => {
    await expect(ensureProfileDir("../escape", { dataDir: dir })).rejects.toThrow(
      "Id de perfil inválido",
    );
  });
});

describe("safeName", () => {
  it("agrega la extensión cuando falta y la respeta cuando existe", () => {
    expect(safeName("perfil", ".md")).toBe("perfil.md");
    expect(safeName("perfil.md", ".md")).toBe("perfil.md");
  });

  it("neutraliza el path traversal quedándose con el nombre base", () => {
    expect(safeName("../../etc/passwd", ".md")).toBe("passwd.md");
    expect(safeName("a/b/c.json", ".json")).toBe("c.json");
  });

  it("reemplaza caracteres no permitidos y conserva acentos, espacios y guiones", () => {
    expect(safeName("mi cv: ñandú*?.md", ".md")).toBe("mi cv_ ñandú__.md");
    expect(safeName("a-b_c.d.md", ".md")).toBe("a-b_c.d.md");
  });

  it("rechaza nombres vacíos u ocultos", () => {
    expect(() => safeName("", ".md")).toThrow("Nombre de archivo inválido");
    expect(() => safeName(".md", ".md")).toThrow("Nombre de archivo inválido");
    expect(() => safeName(".oculto", ".md")).toThrow("Nombre de archivo inválido");
  });
});

describe("slugify", () => {
  it("quita acentos, pasa a minúsculas y separa con guiones", () => {
    expect(slugify("Ingeniería  Sénior / Ñoño")).toBe("ingenieria-senior-nono");
  });

  it("recorta guiones en los extremos", () => {
    expect(slugify("--Hola Mundo!!")).toBe("hola-mundo");
  });

  it("limita a 40 caracteres", () => {
    expect(slugify("a".repeat(60))).toBe("a".repeat(40));
  });

  it("devuelve vacío si no queda nada", () => {
    expect(slugify("!!!")).toBe("");
  });
});

describe("cvPdfFilename", () => {
  it("usa el nombre del primer encabezado y el título del CV", () => {
    expect(cvPdfFilename("intro\n# Ana Pérez\n## Experiencia", "Backend Señor")).toBe(
      "CV-ana-perez-backend-senor.pdf",
    );
  });

  it("sin encabezado usa CV como nombre", () => {
    expect(cvPdfFilename("sin título", "Backend")).toBe("CV-cv-backend.pdf");
  });
});

describe("listFiles", () => {
  it("filtra por extensión y ordena", async () => {
    await writeFile(path.join(dir, "b.md"), "");
    await writeFile(path.join(dir, "a.md"), "");
    await writeFile(path.join(dir, "c.json"), "");
    expect(await listFiles(dir, ".md")).toEqual(["a.md", "b.md"]);
  });

  it("devuelve vacío si el directorio no existe", async () => {
    expect(await listFiles(path.join(dir, "nope"), ".md")).toEqual([]);
  });
});

describe("mtime / removeFile", () => {
  it("lee la fecha de modificación", async () => {
    const file = path.join(dir, "m.md");
    await writeFile(file, "x");
    const when = new Date("2024-01-02T03:04:05Z");
    await utimes(file, when, when);
    expect(await mtime(file)).toBe(when.getTime());
  });

  it("borra el archivo y tolera que no exista", async () => {
    const file = path.join(dir, "r.md");
    await writeFile(file, "x");
    await removeFile(file);
    expect(await listFiles(dir, ".md")).toEqual([]);
    await expect(removeFile(file)).resolves.toBeUndefined();
  });
});
