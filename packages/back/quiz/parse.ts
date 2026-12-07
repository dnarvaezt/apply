import { createHash } from "node:crypto"
import type { QuizReadMode } from "@apply/shared"

export const MIN_DOM_TEXT_CHARS = 20

const SNAPSHOT_UID_RE = /\buid=\S+/g
const SNAPSHOT_CLOCK_RE = /uid=_\s+"\d{1,2}:\d{2}(?::\d{2})?"/g
const SNAPSHOT_VISUAL_RE = /\b(?:image|img|canvas|figure|graphics|svg)\b/i
const HMS_TIMER_RE = /\b\d{1,2}:\d{2}:\d{2}\b/g
const STANDALONE_CLOCK_RE = /^\d{1,2}:\d{2}(?::\d{2})?$/
const DIGITS_ONLY_RE = /^\d+$/
const TIMER_LINE_RE =
  /^.*(?:tiempo\s+restante|time\s+remaining|cron[oó]metro|countdown|timer).*$/gim

export class QuizMcpError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "QuizMcpError"
  }
}

export class QuizAgyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "QuizAgyError"
  }
}

export type PageInfo = {
  pageId: number
  title: string
  url: string
  selected: boolean
}

export type PageSnapshot = {
  pageId: number
  title: string
  url: string
  content: string
  source: QuizReadMode
  visualSignatures: readonly string[]
  screenshotPath?: string
  viewportHeight: number
  scrollHeight: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function parsePageLine(line: string): PageInfo | null {
  let rest = line.trim()
  const colon = rest.indexOf(":")
  if (colon <= 0) return null
  const idPart = rest.slice(0, colon)
  if (!DIGITS_ONLY_RE.test(idPart)) return null
  rest = rest.slice(colon + 1).trim()

  let selected = false
  if (rest.endsWith("[selected]")) {
    selected = true
    rest = rest.slice(0, -"[selected]".length).trimEnd()
  }

  if (!rest.endsWith(")")) return null
  const openParen = rest.lastIndexOf("(")
  if (openParen === -1) return null

  const title = rest.slice(0, openParen).trim()
  const url = rest.slice(openParen + 1, -1).trim()
  if (
    !url ||
    title.includes("(") ||
    title.includes(")") ||
    url.includes("(") ||
    url.includes(")")
  ) {
    return null
  }
  return {
    pageId: Number.parseInt(idPart, 10),
    title,
    url,
    selected,
  }
}

export function parsePages(rawOutput: string): PageInfo[] {
  const pages: PageInfo[] = []
  for (const line of rawOutput.split(/\r?\n/)) {
    const parsed = parsePageLine(line)
    if (parsed) pages.push(parsed)
  }
  return pages
}

export function selectPage(
  pages: readonly PageInfo[],
  opts: { pageId?: number | null; urlMatch?: string | null } = {},
): PageInfo {
  if (pages.length === 0) throw new QuizMcpError("Chrome MCP no reportó pestañas abiertas")
  if (opts.pageId !== undefined && opts.pageId !== null) {
    const match = pages.find((page) => page.pageId === opts.pageId)
    if (match) return match
    throw new QuizMcpError(`Pestaña #${opts.pageId} no encontrada`)
  }
  if (opts.urlMatch) {
    const needle = opts.urlMatch.toLowerCase()
    const match = pages.find(
      (page) =>
        page.url.toLowerCase().includes(needle) || page.title.toLowerCase().includes(needle),
    )
    if (match) return match
    throw new QuizMcpError(`Ninguna pestaña coincide con "${opts.urlMatch}"`)
  }
  const selected = pages.find((page) => page.selected) ?? pages[0]
  if (!selected) throw new QuizMcpError("Chrome MCP no reportó pestañas abiertas")
  return selected
}

function findObjectEnd(text: string, start: number): number {
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (inString) {
      if (ch === "\\") escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === "{") depth += 1
    else if (ch === "}") {
      depth -= 1
      if (depth === 0) return i + 1
    }
  }
  return -1
}

function decodeFirstJsonObject(text: string): Record<string, unknown> | null {
  let idx = 0
  while (idx < text.length) {
    const brace = text.indexOf("{", idx)
    if (brace === -1) return null
    const end = findObjectEnd(text, brace)
    if (end !== -1) {
      try {
        const parsed: unknown = JSON.parse(text.slice(brace, end))
        if (isRecord(parsed)) return parsed
      } catch {
        // seguir escaneando
      }
    }
    idx = brace + 1
  }
  return null
}

function extractFencedBlocks(rawOutput: string): string[] {
  const blocks: string[] = []
  let pos = 0
  while (pos < rawOutput.length) {
    const open = rawOutput.indexOf("```", pos)
    if (open === -1) break
    let contentStart = open + 3
    if (rawOutput.slice(contentStart, contentStart + 4).toLowerCase() === "json") {
      contentStart += 4
    }
    const close = rawOutput.indexOf("```", contentStart)
    if (close === -1) break
    blocks.push(rawOutput.slice(contentStart, close).trim())
    pos = close + 3
  }
  return blocks
}

export function extractScriptPayload(rawOutput: string): Record<string, unknown> | null {
  const stripped = rawOutput.trim()
  if (stripped.startsWith("{")) {
    const direct = decodeFirstJsonObject(stripped)
    if (direct) return direct
  }
  for (const block of extractFencedBlocks(rawOutput)) {
    const parsed = decodeFirstJsonObject(block)
    if (parsed) return parsed
  }
  return decodeFirstJsonObject(rawOutput)
}

export function snapshotVisualMarkers(snapshotText: string, domFailed = false): string[] {
  const markers: string[] = []
  if (domFailed) markers.push("snapshot:dom-fallback")
  if (SNAPSHOT_VISUAL_RE.test(snapshotText)) markers.push("snapshot:visual")
  return markers
}

export function snapshotFromDomPayload(
  pageId: number,
  payload: Record<string, unknown>,
  fallback: { title?: string; url?: string } = {},
): PageSnapshot | null {
  const sections: string[] = []
  const text = String(payload.text ?? "").trim()
  if (text) sections.push(text)
  const frames = String(payload.frames ?? "").trim()
  if (frames) sections.push(`[IFRAMES]\n${frames}`)
  const inputs = String(payload.inputs ?? "").trim()
  if (inputs) sections.push(`[CONTROLES]\n${inputs}`)
  const images = String(payload.images ?? "").trim()
  if (images) sections.push(`[IMÁGENES]\n${images}`)
  const content = sections.join("\n\n").trim()

  const visualSignatures = Array.isArray(payload.visuals)
    ? payload.visuals.map((item) => String(item).trim()).filter(Boolean)
    : []
  if (content.length < MIN_DOM_TEXT_CHARS && visualSignatures.length === 0) return null

  const num = (v: unknown) => {
    const n = Number(v)
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0
  }
  return {
    pageId,
    title: String(payload.title || fallback.title || ""),
    url: String(payload.url || fallback.url || ""),
    content,
    source: "dom",
    visualSignatures,
    viewportHeight: num(payload.viewportHeight),
    scrollHeight: num(payload.scrollHeight),
  }
}

export function computeFingerprint(snapshot: PageSnapshot, ignoreTimers = true): string {
  let normalized = snapshot.content.replace(/\r\n/g, "\n").replace(/\r/g, "\n")
  if (snapshot.source === "snapshot") {
    normalized = normalized.replace(SNAPSHOT_UID_RE, "uid=_")
    if (ignoreTimers) normalized = normalized.replace(SNAPSHOT_CLOCK_RE, 'uid=_ "00:00"')
  }
  if (ignoreTimers) {
    normalized = normalized.replace(TIMER_LINE_RE, "").replace(HMS_TIMER_RE, "00:00:00")
  }
  const lines = normalized
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && (!ignoreTimers || !STANDALONE_CLOCK_RE.test(line)))
  let canonical = `${snapshot.url}\n---\n${lines.join("\n")}`
  if (snapshot.visualSignatures.length > 0) {
    canonical += `\n---VISUALS---\n${snapshot.visualSignatures.join("\n")}`
  }
  return createHash("sha256").update(canonical, "utf-8").digest("hex")
}
