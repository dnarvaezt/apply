import { readdirSync } from "node:fs"
import { join, relative } from "node:path"

const ROOT = process.cwd()

const SKIPPED_DIRECTORIES = new Set([
  "node_modules",
  "dist",
  "data",
  "coverage",
  "reports",
  "test-results",
  "playwright-report",
  "blob-report",
])

const ALLOWED_BASENAMES = new Set([
  "AGENTS.md",
  "CLAUDE.md",
  "Dockerfile",
  "LICENSE",
  "Makefile",
  "README.md",
])

const EXCEPTED_PREFIXES = ["packages/back/db/drizzle"]

const KEBAB_DIRECTORY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const KEBAB_FILE = /^\.?[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)*$/
const DYNAMIC_SEGMENT = /^\[.*\]$/
const ROUTE_GROUP = /^\(.*\)$/

function isExcepted(path) {
  return EXCEPTED_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
}

function isValidName(name, isDirectory) {
  if (ALLOWED_BASENAMES.has(name)) {
    return true
  }

  if (DYNAMIC_SEGMENT.test(name) || ROUTE_GROUP.test(name)) {
    return true
  }

  return isDirectory ? KEBAB_DIRECTORY.test(name) : KEBAB_FILE.test(name)
}

const violations = []
let checked = 0

function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) {
      continue
    }

    if (entry.isDirectory() && SKIPPED_DIRECTORIES.has(entry.name)) {
      continue
    }

    const absolute = join(directory, entry.name)
    const path = relative(ROOT, absolute).split("\\").join("/")

    if (isExcepted(path)) {
      continue
    }

    checked += 1

    if (!isValidName(entry.name, entry.isDirectory())) {
      violations.push({ path, isDirectory: entry.isDirectory() })
    }

    if (entry.isDirectory()) {
      walk(absolute)
    }
  }
}

walk(ROOT)

if (violations.length > 0) {
  for (const violation of violations) {
    const expected = violation.isDirectory ? "kebab-case" : "kebab-case with a lowercase extension"
    console.error(`× ${violation.path}: expected ${expected}`)
  }

  console.error(`\nFound ${violations.length} naming violation(s).`)
  process.exit(1)
}

console.log(`Naming check passed (${checked} entries).`)
