import { type ChildProcess, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { QuizImagesMode, QuizReadMode } from "@apply/shared";
import { chromeAcceptsDebugging, findChromePath } from "../chrome.ts";
import { resolveBrowserMcpBin } from "../claude/browser-mcp.ts";
import { DOM_EXTRACTION_JS, VISIBILITY_CHECK_JS } from "./dom-scripts.ts";
import {
  extractScriptPayload,
  type PageInfo,
  type PageSnapshot,
  parsePages,
  QuizMcpError,
  selectPage,
  snapshotFromDomPayload,
  snapshotVisualMarkers,
} from "./parse.ts";

const MCP_PROTOCOL_VERSION = "2024-11-05";
const MAX_AUTO_FULL_PAGE_HEIGHT = 2800;

export type McpServerConfig = { command: string[]; env: Record<string, string> };

export type McpContentBlock = { type?: string; text?: string; data?: string; mimeType?: string };
export type McpToolResult = { content?: McpContentBlock[]; isError?: boolean };

export type QuizMcpCaller = {
  callTool: (name: string, args: Record<string, unknown>, timeoutMs?: number) => Promise<string>;
  callToolRaw: (
    name: string,
    args: Record<string, unknown>,
    timeoutMs?: number,
  ) => Promise<McpToolResult>;
  close: () => Promise<void>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function defaultChromeDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.CHROME_USER_DATA_DIR?.trim()) return env.CHROME_USER_DATA_DIR.trim();
  if (process.platform === "darwin") {
    return path.join(homedir(), "Library", "Application Support", "Google", "Chrome");
  }
  return path.join(homedir(), ".config", "google-chrome");
}

function readMcpConfigFromGemini(home = homedir()): McpServerConfig | null {
  const file = path.join(home, ".gemini", "config", "mcp_config.json");
  try {
    if (!existsSync(file) || !statSync(file).isFile()) return null;
    const parsed: unknown = JSON.parse(readFileSync(file, "utf-8"));
    if (!isRecord(parsed) || !isRecord(parsed.mcpServers)) return null;
    const entry = parsed.mcpServers["chrome-devtools"];
    if (!isRecord(entry) || typeof entry.command !== "string" || !Array.isArray(entry.args)) {
      return null;
    }
    const env: Record<string, string> = {};
    if (isRecord(entry.env)) {
      for (const [k, v] of Object.entries(entry.env)) env[k] = String(v);
    }
    return { command: [entry.command, ...entry.args.map(String)], env };
  } catch {
    return null;
  }
}

export function resolveQuizMcpConfig(env: NodeJS.ProcessEnv = process.env): McpServerConfig {
  const bin = resolveBrowserMcpBin();
  if (env.CHROME_BROWSER_URL?.trim()) {
    return {
      command: [process.execPath, bin, `--browserUrl=${env.CHROME_BROWSER_URL.trim()}`],
      env: {},
    };
  }
  const userDataDir = defaultChromeDir(env);
  if (chromeAcceptsDebugging(userDataDir)) {
    return {
      command: [process.execPath, bin, "--autoConnect", `--userDataDir=${userDataDir}`],
      env: {},
    };
  }
  const fromGemini = readMcpConfigFromGemini();
  if (fromGemini) return fromGemini;
  return {
    command: [
      process.execPath,
      bin,
      "--headless",
      "--isolated",
      `--executablePath=${findChromePath(env)}`,
      "--no-usage-statistics",
    ],
    env: {},
  };
}

export async function terminateChild(proc: ChildProcess | null, waitMs = 500): Promise<void> {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
  const closed = new Promise<void>((resolve) => {
    proc.once("exit", () => resolve());
    proc.once("error", () => resolve());
  });
  proc.kill("SIGTERM");
  const timer = setTimeout(() => {
    if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL");
  }, waitMs);
  await closed;
  clearTimeout(timer);
}

function extractTextBlocks(blocks: readonly McpContentBlock[]): string {
  return blocks
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text ?? "")
    .filter(Boolean)
    .join("\n")
    .trim();
}

type Pending = {
  method: string;
  timer: ReturnType<typeof setTimeout>;
  resolve: (result: Record<string, unknown>) => void;
  reject: (err: Error) => void;
};

export class ChromeMcpClient implements QuizMcpCaller {
  private readonly config: McpServerConfig;
  private readonly timeoutMs: number;
  private proc: ChildProcess | null = null;
  private nextId = 1;
  private stdoutBuf = "";
  private stderrLines: string[] = [];
  private readonly pending = new Map<number, Pending>();

  constructor(config: McpServerConfig, timeoutSeconds = 15) {
    this.config = config;
    this.timeoutMs = Math.max(200, Math.round(timeoutSeconds * 1000));
  }

  private rejectAll(reason: string): void {
    const tail = this.stderrLines.join("\n");
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(new QuizMcpError(`${reason} (${entry.method}). ${tail}`));
    }
  }

  private handleLine(raw: string): void {
    const trimmed = raw.trim();
    if (!trimmed) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (!isRecord(parsed) || typeof parsed.id !== "number") return;
    const entry = this.pending.get(parsed.id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(parsed.id);
    if ("error" in parsed) {
      entry.reject(
        new QuizMcpError(`Chrome MCP error (${entry.method}): ${JSON.stringify(parsed.error)}`),
      );
      return;
    }
    if (!isRecord(parsed.result)) {
      entry.reject(new QuizMcpError(`Respuesta inesperada de Chrome MCP (${entry.method})`));
      return;
    }
    entry.resolve(parsed.result);
  }

  private writeMessage(payload: Record<string, unknown>): void {
    const proc = this.proc;
    if (!proc?.stdin || proc.exitCode !== null || proc.stdin.destroyed) {
      throw new QuizMcpError("Chrome MCP no está activo");
    }
    proc.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  private request(
    method: string,
    params: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<Record<string, unknown>> {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new QuizMcpError(`Timeout esperando Chrome MCP (${method})`));
      }, timeoutMs ?? this.timeoutMs);
      this.pending.set(id, { method, timer, resolve, reject });
      try {
        this.writeMessage({ jsonrpc: "2.0", id, method, params });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new QuizMcpError(String(err)));
      }
    });
  }

  async start(): Promise<void> {
    if (this.proc && this.proc.exitCode === null && !this.proc.killed) return;
    await this.close();
    const [cmd, ...args] = this.config.command;
    if (!cmd) throw new QuizMcpError("Comando Chrome MCP vacío");
    const proc = spawn(cmd, args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, ...this.config.env },
    });
    this.proc = proc;
    this.stdoutBuf = "";
    this.stderrLines = [];
    proc.stdout?.setEncoding("utf-8");
    proc.stdout?.on("data", (chunk: string) => {
      this.stdoutBuf += chunk;
      let idx = this.stdoutBuf.indexOf("\n");
      while (idx !== -1) {
        const line = this.stdoutBuf.slice(0, idx);
        this.stdoutBuf = this.stdoutBuf.slice(idx + 1);
        this.handleLine(line);
        idx = this.stdoutBuf.indexOf("\n");
      }
    });
    proc.stderr?.setEncoding("utf-8");
    proc.stderr?.on("data", (chunk: string) => {
      for (const line of chunk.split(/\r?\n/)) {
        if (!line.trim()) continue;
        this.stderrLines.push(line.trimEnd());
        if (this.stderrLines.length > 40) this.stderrLines.shift();
      }
    });
    proc.on("error", (err) => this.rejectAll(`Error Chrome MCP: ${err.message}`));
    proc.on("exit", () => this.rejectAll("Chrome MCP cerró stdout"));
    try {
      await this.request("initialize", {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "apply-quiz-watcher", version: "1.0.0" },
      });
      this.writeMessage({ jsonrpc: "2.0", method: "notifications/initialized", params: {} });
    } catch (err) {
      await this.close();
      throw err;
    }
  }

  async close(): Promise<void> {
    const proc = this.proc;
    this.proc = null;
    this.stdoutBuf = "";
    this.rejectAll("Cliente Chrome MCP cerrado");
    if (!proc) return;
    proc.stdin?.end();
    await terminateChild(proc, 1500);
  }

  async callToolRaw(
    name: string,
    args: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<McpToolResult> {
    await this.start();
    const result = (await this.request(
      "tools/call",
      { name, arguments: args },
      timeoutMs,
    )) as McpToolResult;
    if (result.isError) {
      throw new QuizMcpError(
        `Herramienta ${name} falló: ${extractTextBlocks(result.content ?? []) || "error"}`,
      );
    }
    return result;
  }

  async callTool(name: string, args: Record<string, unknown>, timeoutMs?: number): Promise<string> {
    return extractTextBlocks((await this.callToolRaw(name, args, timeoutMs)).content ?? []);
  }
}

export class ScreenshotStore {
  private readonly maxKept: number;
  private dir: string | null = null;
  private counter = 0;
  private readonly paths: string[] = [];

  constructor(maxKept = 4) {
    this.maxKept = Math.max(1, maxKept);
  }

  get directory(): string {
    if (!this.dir) this.dir = path.resolve(mkdtempSync(path.join(tmpdir(), "apply-quiz-qa-")));
    return this.dir;
  }

  nextPath(tag: string): string {
    this.counter += 1;
    const safe = tag.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 16) || "page";
    return path.join(this.directory, `shot-${String(this.counter).padStart(4, "0")}-${safe}.png`);
  }

  recordAndPrune(filePath: string): void {
    this.paths.push(filePath);
    while (this.paths.length > this.maxKept) {
      const stale = this.paths.shift();
      if (!stale) continue;
      try {
        unlinkSync(stale);
      } catch {
        // ignorar archivo ausente
      }
    }
  }

  close(): void {
    const target = this.dir;
    this.dir = null;
    this.paths.length = 0;
    if (target) rmSync(target, { recursive: true, force: true });
  }
}

export function shouldCaptureScreenshot(
  snapshot: PageSnapshot,
  imagesMode: QuizImagesMode = "auto",
): boolean {
  if (imagesMode === "off") return false;
  if (imagesMode === "always") return true;
  return snapshot.visualSignatures.length > 0;
}

export async function capturePageScreenshot(
  client: QuizMcpCaller,
  snapshot: PageSnapshot,
  destPath: string,
): Promise<string> {
  mkdirSync(path.dirname(destPath), { recursive: true });
  const limit = Math.max(snapshot.viewportHeight * 3, MAX_AUTO_FULL_PAGE_HEIGHT);
  const useFullPage = snapshot.scrollHeight > 0 && snapshot.scrollHeight <= limit;

  const invoke = (fullPage: boolean) =>
    client.callToolRaw("take_screenshot", {
      pageId: snapshot.pageId,
      filePath: destPath,
      format: "png",
      fullPage,
    });

  let result: McpToolResult;
  try {
    result = await invoke(useFullPage);
  } catch (err) {
    if (!(err instanceof QuizMcpError) || !useFullPage) throw err;
    result = await invoke(false);
  }

  if (existsSync(destPath) && statSync(destPath).size > 0) return destPath;
  for (const block of result.content ?? []) {
    if (block.type === "image" && typeof block.data === "string" && block.data.trim()) {
      const decoded = Buffer.from(block.data.trim(), "base64");
      if (decoded.length > 0) {
        writeFileSync(destPath, decoded);
        return destPath;
      }
    }
  }
  throw new QuizMcpError("take_screenshot no generó imagen");
}

async function resolveActivePage(
  client: QuizMcpCaller,
  pages: readonly PageInfo[],
  opts: { pageId?: number | null; urlMatch?: string | null },
): Promise<PageInfo> {
  if ((opts.pageId !== undefined && opts.pageId !== null) || opts.urlMatch) {
    return selectPage(pages, opts);
  }
  if (pages.length <= 1) return selectPage(pages);
  let firstVisible: PageInfo | null = null;
  for (const page of pages) {
    if (!/^(?:https?|file):\/\//i.test(page.url)) continue;
    try {
      const raw = await client.callTool(
        "evaluate_script",
        { pageId: page.pageId, function: VISIBILITY_CHECK_JS, waitForStableDom: false },
        3000,
      );
      const payload = extractScriptPayload(raw);
      if (!payload) continue;
      if (payload.visible && payload.focused) return page;
      if (payload.visible && !firstVisible) firstVisible = page;
    } catch {
      // ignorar pestañas no scriptables
    }
  }
  return firstVisible ?? selectPage(pages);
}

export async function readQuizPage(
  client: QuizMcpCaller,
  opts: {
    pageId?: number | null;
    urlMatch?: string | null;
    mode?: QuizReadMode;
    stickyPageId?: number | null;
  } = {},
): Promise<PageSnapshot> {
  const mode = opts.mode ?? "dom";
  const fastId = opts.pageId ?? opts.stickyPageId ?? null;
  if (mode === "dom" && fastId !== null) {
    try {
      const raw = await client.callTool(
        "evaluate_script",
        { pageId: fastId, function: DOM_EXTRACTION_JS, waitForStableDom: false },
        5000,
      );
      const payload = extractScriptPayload(raw);
      const matches =
        !opts.urlMatch ||
        String(payload?.url ?? "")
          .toLowerCase()
          .includes(opts.urlMatch.toLowerCase()) ||
        String(payload?.title ?? "")
          .toLowerCase()
          .includes(opts.urlMatch.toLowerCase());
      if (payload && matches) {
        const snap = snapshotFromDomPayload(fastId, payload);
        if (snap) return snap;
      }
    } catch {
      // caer a list_pages
    }
  }

  const pages = parsePages(await client.callTool("list_pages", {}));
  const target = await resolveActivePage(client, pages, opts);
  if (mode === "snapshot") {
    const text = await client.callTool("take_snapshot", { pageId: target.pageId });
    return {
      pageId: target.pageId,
      title: target.title,
      url: target.url,
      content: text,
      source: "snapshot",
      visualSignatures: snapshotVisualMarkers(text),
      viewportHeight: 0,
      scrollHeight: 0,
    };
  }

  let domError: QuizMcpError | null = null;
  try {
    const raw = await client.callTool("evaluate_script", {
      pageId: target.pageId,
      function: DOM_EXTRACTION_JS,
      waitForStableDom: false,
    });
    const payload = extractScriptPayload(raw);
    const snap = payload ? snapshotFromDomPayload(target.pageId, payload, target) : null;
    if (snap) return snap;
  } catch (err) {
    if (err instanceof QuizMcpError) domError = err;
    else throw err;
  }

  const text = await client.callTool("take_snapshot", { pageId: target.pageId });
  return {
    pageId: target.pageId,
    title: target.title,
    url: target.url,
    content: text,
    source: "snapshot",
    visualSignatures: snapshotVisualMarkers(text, domError !== null),
    viewportHeight: 0,
    scrollHeight: 0,
  };
}
