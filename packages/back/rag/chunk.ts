export interface Chunk {
  id: string
  file: string
  heading: string
  text: string
}

const MAX_CHARS = 1400
const NUMBERED_ITEM_RE = /^\d+\.\s/

function parseHeading(line: string): { level: number; title: string } | null {
  let level = 0
  while (level < line.length && line[level] === "#") level += 1
  if (level < 1 || level > 6) return null
  const next = line[level]
  if (next !== " " && next !== "\t") return null
  return { level, title: line.slice(level + 1).trim() }
}

function isBlockBoundaryLine(line: string): boolean {
  if (line.length === 0) return true
  const trimmed = line.trimStart()
  if (trimmed.length === 0) return false
  if (
    (trimmed[0] === "-" || trimmed[0] === "*" || trimmed[0] === "+") &&
    (trimmed[1] === " " || trimmed[1] === "\t")
  ) {
    return true
  }
  return NUMBERED_ITEM_RE.test(trimmed)
}

function splitBlocks(body: string): string[] {
  const lines = body.split("\n")
  const blocks: string[] = []
  let current = lines[0] ?? ""
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i] ?? ""
    if (isBlockBoundaryLine(line)) {
      blocks.push(current)
      current = line
    } else {
      current += `\n${line}`
    }
  }
  blocks.push(current)
  return blocks
}

/**
 * Divide un markdown en secciones por encabezados. Cada sección conserva la ruta
 * de encabezados ("Experiencia > Empresa X") para que el modelo tenga contexto.
 * Las secciones largas se parten por párrafos/viñetas repitiendo el encabezado.
 */
export function chunkMarkdown(file: string, markdown: string): Chunk[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n")
  const stack: string[] = []
  const sections: { heading: string; body: string[] }[] = []
  let current: { heading: string; body: string[] } = { heading: "", body: [] }

  for (const line of lines) {
    const heading = parseHeading(line)
    if (heading) {
      sections.push(current)
      stack.length = heading.level - 1
      stack[heading.level - 1] = heading.title
      current = { heading: stack.filter(Boolean).join(" > "), body: [] }
    } else {
      current.body.push(line)
    }
  }
  sections.push(current)

  const chunks: Chunk[] = []
  for (const section of sections) {
    const body = section.body.join("\n").trim()
    if (!body) continue
    for (const piece of splitLong(body)) {
      chunks.push({
        id: `${file}#${chunks.length}`,
        file,
        heading: section.heading || file,
        text: piece,
      })
    }
  }
  return chunks
}

function splitLong(body: string): string[] {
  if (body.length <= MAX_CHARS) return [body]
  const blocks = splitBlocks(body)
  const out: string[] = []
  let buf = ""
  for (const block of blocks) {
    if (buf && buf.length + block.length > MAX_CHARS) {
      out.push(buf.trim())
      buf = ""
    }
    buf += `${block}\n`
  }
  if (buf.trim()) out.push(buf.trim())
  return out
}
