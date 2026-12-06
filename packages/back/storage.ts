import { copyFile, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { parseId } from "./ids.ts"
import { resolveDataDir } from "./paths.ts"
import { PROFILE_TEMPLATES } from "./templates.ts"

export const DATA_DIR = resolveDataDir(process.env.CV_DATA_DIR)
export const PROFILE_DIR = path.join(DATA_DIR, "profile")
export const PROFILES_DIR = path.join(DATA_DIR, "profiles")

const LEGACY_PROFILE_ORDER_FILE = ".order.json"

async function seedTemplates(dir: string): Promise<void> {
  for (const [name, content] of Object.entries(PROFILE_TEMPLATES)) {
    await writeFile(path.join(dir, name), content, "utf8")
  }
}

/**
 * Prepara el directorio de datos sin consultar PostgreSQL: crea `data/profiles/` (si aplica)
 * y el perfil legacy con plantillas cuando no tiene ningún `.md`.
 */
export async function ensureDataDirs(
  profileDir = PROFILE_DIR,
  profilesDir = profileDir === PROFILE_DIR ? PROFILES_DIR : undefined,
): Promise<void> {
  if (profilesDir) await mkdir(profilesDir, { recursive: true })
  await mkdir(profileDir, { recursive: true })
  const existing = await listFiles(profileDir, ".md")
  if (existing.length === 0) await seedTemplates(profileDir)
}

/** Ruta aislada `data/profiles/<profileId>`; valida el id con `parseId` contra path traversal. */
export function profileDir(profileId: string | number, baseDir = DATA_DIR): string {
  const numeric = parseId(String(profileId))
  if (numeric === null) throw new Error("Id de perfil inválido")
  return path.join(baseDir, "profiles", String(numeric))
}

export interface EnsureProfileDirOptions {
  legacyDir?: string
  dataDir?: string
}

async function listLegacyProfileFiles(legacyDir: string): Promise<string[]> {
  try {
    const entries = await readdir(legacyDir, { withFileTypes: true })
    return entries
      .filter(
        (entry) =>
          entry.isFile() &&
          (entry.name.endsWith(".md") || entry.name === LEGACY_PROFILE_ORDER_FILE),
      )
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
    throw error
  }
}

/**
 * Garantiza la existencia de `data/profiles/<profileId>/`:
 * 1. Si el directorio ya existe → no-op (nunca resucita borrados ni pisa existentes).
 * 2. Si `ENOENT` y `legacyDir` tiene `.md` o `.order.json` → copia sin alterar `legacyDir`.
 * 3. Si `ENOENT` y sin archivos legacy → crea el directorio y siembra `PROFILE_TEMPLATES`.
 */
export async function ensureProfileDir(
  profileId: string | number,
  options: EnsureProfileDirOptions = {},
): Promise<string> {
  const targetDir = profileDir(profileId, options.dataDir)
  try {
    await stat(targetDir)
    return targetDir
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }

  await mkdir(targetDir, { recursive: true })
  if (options.legacyDir) {
    const legacyFiles = await listLegacyProfileFiles(options.legacyDir)
    if (legacyFiles.length > 0) {
      for (const name of legacyFiles) {
        await copyFile(path.join(options.legacyDir, name), path.join(targetDir, name))
      }
      return targetDir
    }
  }

  await seedTemplates(targetDir)
  return targetDir
}

export async function listFiles(dir: string, ext: string): Promise<string[]> {
  try {
    const entries = await readdir(dir)
    return entries.filter((f) => f.endsWith(ext)).sort((a, b) => a.localeCompare(b))
  } catch {
    return []
  }
}

export async function mtime(file: string): Promise<number> {
  return (await stat(file)).mtimeMs
}

export async function removeFile(file: string): Promise<void> {
  await rm(file, { force: true })
}

/** Evita path traversal: solo nombres simples. */
export function safeName(name: string, ext: string): string {
  const base = path.basename(name).replace(/[^\w.\- áéíóúñÁÉÍÓÚÑ]/g, "_")
  const withExt = base.endsWith(ext) ? base : `${base}${ext}`
  if (withExt === ext || withExt.startsWith(".")) throw new Error("Nombre de archivo inválido")
  return withExt
}

export function slugify(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40)
}

/** Nombre del PDF de un CV: `CV-<persona>-<título>.pdf`, igual al descargar y al enviarlo (#21). */
export function cvPdfFilename(markdown: string, title: string): string {
  const titleLine = markdown.split("\n").find((l) => l.startsWith("# "))
  const name = titleLine ? titleLine.slice(2).trim() : "CV"
  return `CV-${slugify(name)}-${slugify(title)}.pdf`
}
