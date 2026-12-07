import { type ChildProcess, spawn } from "node:child_process"
import { accessSync, constants } from "node:fs"
import path from "node:path"
import { terminateChild } from "./mcp-client.ts"
import { extractScriptPayload, type PageSnapshot, QuizAgyError } from "./parse.ts"

function extractLabelValue(line: string, label: string): string | null {
  let trimmed = line.trim()
  if (trimmed.startsWith("**")) trimmed = trimmed.slice(2)
  else if (trimmed.startsWith("*")) trimmed = trimmed.slice(1)
  if (!trimmed.toUpperCase().startsWith(label)) return null
  let rest = trimmed.slice(label.length)
  if (rest.startsWith("**")) rest = rest.slice(2)
  else if (rest.startsWith("*")) rest = rest.slice(1)
  rest = rest.trimStart()
  if (!rest.startsWith(":")) return null
  return rest.slice(1).trimStart()
}

function parseLabeledQa(cleaned: string): { question: string; answer: string } | null {
  const lines = cleaned.split("\n")
  let questionStart = -1
  let questionFirstLine = ""
  for (let i = 0; i < lines.length; i += 1) {
    const val = extractLabelValue(lines[i] ?? "", "PREGUNTA")
    if (val !== null) {
      questionStart = i
      questionFirstLine = val
      break
    }
  }
  if (questionStart === -1) return null

  let answerStart = -1
  let answerFirstLine = ""
  for (let i = questionStart + 1; i < lines.length; i += 1) {
    const val = extractLabelValue(lines[i] ?? "", "RESPUESTA")
    if (val !== null) {
      answerStart = i
      answerFirstLine = val
      break
    }
  }
  if (answerStart === -1) return null

  const question = [questionFirstLine, ...lines.slice(questionStart + 1, answerStart)]
    .join("\n")
    .trim()
  const answer = [answerFirstLine, ...lines.slice(answerStart + 1)].join("\n").trim()
  if (!question || !answer) return null
  return { question, answer }
}

export type QaAnswer = { question: string; answer: string; raw: string }

export type AgyRunnerOpts = {
  agyBinary?: string
  timeoutSeconds?: number
  model?: string | null
  effort?: string | null
  maxChars?: number
}

function findExecutable(binary: string): string | null {
  if (binary.includes("/") || binary.includes("\\")) {
    try {
      accessSync(binary, constants.X_OK)
      return binary
    } catch {
      return null
    }
  }
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue
    const candidate = path.join(dir, binary)
    try {
      accessSync(candidate, constants.X_OK)
      return candidate
    } catch {
      // continuar
    }
  }
  return null
}

export function buildAgyPrompt(snapshot: PageSnapshot, maxChars = 60_000): string {
  let content = snapshot.content
  let truncatedNote = ""
  if (content.length > maxChars) {
    content = content.slice(0, maxChars)
    truncatedNote = `\n[Contenido truncado a ${maxChars} caracteres]`
  }
  if (!content.trim() && snapshot.screenshotPath) {
    content = "(Sin texto DOM; lee el enunciado, figuras y opciones directamente de la imagen.)"
  }
  const imageInstruction = snapshot.screenshotPath
    ? [
        "IMPORTANTE — IMÁGENES EN LA PÁGINA:",
        "ANTES de responder, usa la herramienta read_file para inspeccionar la captura de pantalla en:",
        snapshot.screenshotPath,
        "Lee y analiza TODO el contenido visual de la imagen combinándolo con el texto de la página.",
        "",
        "",
      ].join("\n")
    : ""

  return (
    `${imageInstruction}` +
    "Ignora menús, cookies, temporizadores y pies de página.\n" +
    "Identifica la pregunta o ejercicio activo en la página y da la respuesta correcta de forma DIRECTA y BREVE.\n" +
    "- pregunta: enunciado corto (1-2 líneas) + opciones si existen.\n" +
    "- respuesta: opción/valor exacto primero y máximo 1 frase corta de razón.\n" +
    "Responde SOLO JSON válido sin markdown:\n" +
    '{"pregunta": "...", "respuesta": "..."}\n\n' +
    `URL: ${snapshot.url}\n` +
    `Título: ${snapshot.title}\n` +
    "=== PÁGINA ===\n" +
    `${content}${truncatedNote}`
  )
}

export function buildAgyCommand(snapshot: PageSnapshot, opts: AgyRunnerOpts = {}): string[] {
  const bin = opts.agyBinary ?? "agy"
  const timeout = opts.timeoutSeconds ?? 45
  const effort = opts.effort === undefined ? "low" : opts.effort
  const prompt = buildAgyPrompt(snapshot, opts.maxChars ?? 60_000)
  const cmd = [bin, "--print-timeout", `${timeout}s`, "--disable-slash-commands"]
  if (snapshot.screenshotPath)
    cmd.push("--add-dir", path.dirname(path.resolve(snapshot.screenshotPath)))
  if (opts.model) cmd.push("--model", opts.model)
  if (effort) cmd.push("--effort", effort)
  cmd.push("-p", prompt)
  return cmd
}

export function parseAgyResponse(rawOutput: string): QaAnswer {
  const cleaned = rawOutput.trim()
  const payload = extractScriptPayload(cleaned)
  if (payload) {
    const q = payload.pregunta ?? payload.question
    const a = payload.respuesta ?? payload.answer
    if (q !== undefined || a !== undefined) {
      return { question: String(q ?? "").trim(), answer: String(a ?? "").trim(), raw: cleaned }
    }
  }
  const labeled = parseLabeledQa(cleaned)
  if (labeled) {
    return {
      question: labeled.question,
      answer: labeled.answer,
      raw: cleaned,
    }
  }
  return { question: "(Respuesta sin formato JSON estructurado)", answer: cleaned, raw: cleaned }
}

export type AgyCallbacks = {
  onResult: (snapshot: PageSnapshot, qa: QaAnswer, elapsed: number) => void
  onError: (fingerprint: string, err: QuizAgyError) => void
}

export class LatestAgyRunner {
  private readonly opts: {
    agyBinary: string
    timeoutSeconds: number
    model: string | null
    effort: string | null
    maxChars: number
  }
  private generation = 0
  private activeProc: ChildProcess | null = null
  private activePromise: Promise<void> | null = null

  constructor(opts: AgyRunnerOpts = {}) {
    this.opts = {
      agyBinary: opts.agyBinary ?? process.env.QUIZ_AGY_BIN ?? "agy",
      timeoutSeconds: opts.timeoutSeconds ?? 45,
      model: opts.model ?? process.env.QUIZ_AGY_MODEL ?? null,
      effort: opts.effort === undefined ? (process.env.QUIZ_AGY_EFFORT ?? "low") : opts.effort,
      maxChars: opts.maxChars ?? 60_000,
    }
  }

  submit(snapshot: PageSnapshot, fingerprint: string, callbacks: AgyCallbacks): number {
    this.generation += 1
    const gen = this.generation
    const stale = this.activeProc
    this.activeProc = null
    if (stale) void terminateChild(stale, 200)
    this.activePromise = this.runGeneration(gen, snapshot, fingerprint, callbacks)
    return gen
  }

  private runOnce(
    gen: number,
    cmd: string[],
  ): Promise<{ code: number; stdout: string; stderr: string; timedOut: boolean } | null> {
    const [bin, ...args] = cmd
    if (!bin) return Promise.reject(new QuizAgyError("Comando agy vacío"))
    return new Promise((resolve, reject) => {
      const proc = spawn(bin, args, {
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, NO_COLOR: "1" },
      })
      if (gen !== this.generation) {
        void terminateChild(proc, 200)
        resolve(null)
        return
      }
      this.activeProc = proc
      let stdout = ""
      let stderr = ""
      let timedOut = false
      const timer = setTimeout(
        () => {
          timedOut = true
          void terminateChild(proc, 200)
        },
        (this.opts.timeoutSeconds + 15) * 1000,
      )
      proc.stdout?.setEncoding("utf-8")
      proc.stdout?.on("data", (c: string) => {
        stdout += c
      })
      proc.stderr?.setEncoding("utf-8")
      proc.stderr?.on("data", (c: string) => {
        stderr += c
      })
      proc.once("error", (err) => {
        clearTimeout(timer)
        if (this.activeProc === proc) this.activeProc = null
        reject(new QuizAgyError(`Error ejecutando ${bin}: ${err.message}`))
      })
      proc.once("close", (code) => {
        clearTimeout(timer)
        if (this.activeProc === proc) this.activeProc = null
        resolve({ code: code ?? 1, stdout, stderr, timedOut })
      })
    })
  }

  private async runGeneration(
    gen: number,
    snapshot: PageSnapshot,
    fingerprint: string,
    callbacks: AgyCallbacks,
  ): Promise<void> {
    const started = performance.now()
    if (!findExecutable(this.opts.agyBinary)) {
      if (gen === this.generation) {
        callbacks.onError(
          fingerprint,
          new QuizAgyError(`Binario "${this.opts.agyBinary}" no encontrado en PATH`),
        )
      }
      return
    }
    const cmd = buildAgyCommand(snapshot, this.opts)
    let lastCode = 0
    let lastStderr = ""

    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (gen !== this.generation) return
      let outcome: { code: number; stdout: string; stderr: string; timedOut: boolean } | null
      try {
        outcome = await this.runOnce(gen, cmd)
      } catch (err) {
        if (gen === this.generation) {
          callbacks.onError(
            fingerprint,
            err instanceof QuizAgyError ? err : new QuizAgyError(String(err)),
          )
        }
        return
      }
      if (!outcome || gen !== this.generation) return
      if (outcome.timedOut) {
        callbacks.onError(
          fingerprint,
          new QuizAgyError(`agy superó el tiempo límite (${this.opts.timeoutSeconds}s)`),
        )
        return
      }
      if (outcome.stdout.trim()) {
        callbacks.onResult(
          snapshot,
          parseAgyResponse(outcome.stdout),
          (performance.now() - started) / 1000,
        )
        return
      }
      lastCode = outcome.code
      lastStderr = outcome.stderr.trim()
      if (outcome.code !== 0) break
    }

    if (gen === this.generation) {
      callbacks.onError(
        fingerprint,
        new QuizAgyError(`agy no devolvió respuesta (exit=${lastCode}): ${lastStderr.slice(-300)}`),
      )
    }
  }

  async cancel(): Promise<void> {
    this.generation += 1
    const proc = this.activeProc
    this.activeProc = null
    await terminateChild(proc, 500)
    if (this.activePromise) {
      await Promise.race([this.activePromise, new Promise<void>((r) => setTimeout(r, 1000))])
      this.activePromise = null
    }
  }
}
