import type {
  QuizEntry,
  QuizImagesMode,
  QuizPageMeta,
  QuizReadMode,
  QuizServerMessage,
  QuizSessionState,
  QuizSessionStatus,
} from "@apply/shared";
import { LatestAgyRunner, type QaAnswer } from "./agy.ts";
import {
  ChromeMcpClient,
  capturePageScreenshot,
  type QuizMcpCaller,
  readQuizPage,
  resolveQuizMcpConfig,
  ScreenshotStore,
  shouldCaptureScreenshot,
} from "./mcp-client.ts";
import {
  computeFingerprint,
  MIN_DOM_TEXT_CHARS,
  type PageSnapshot,
  parsePages,
  type QuizAgyError,
  QuizMcpError,
} from "./parse.ts";

const MAX_HISTORY = 20;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function nowStamp(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function metaOf(snap: PageSnapshot): QuizPageMeta {
  return {
    pageId: snap.pageId,
    title: snap.title,
    url: snap.url,
    source: snap.source,
    hasImage: Boolean(snap.screenshotPath),
  };
}

export type QuizSessionDeps = {
  intervalSeconds?: number;
  mode?: QuizReadMode;
  images?: QuizImagesMode;
  client?: QuizMcpCaller;
  runner?: LatestAgyRunner;
  emit: (message: QuizServerMessage) => void;
};

export class QuizSession {
  private readonly intervalSeconds: number;
  private readonly mode: QuizReadMode;
  private readonly images: QuizImagesMode;
  private readonly providedClient?: QuizMcpCaller;
  private client: QuizMcpCaller | null = null;
  private readonly runner: LatestAgyRunner;
  private readonly screenshots = new ScreenshotStore();
  private readonly emit: (message: QuizServerMessage) => void;

  private status: QuizSessionStatus = "idle";
  private targetUrl: string | null = null;
  private page: QuizPageMeta | null = null;
  private current: QuizEntry | null = null;
  private readonly history: QuizEntry[] = [];
  private error: string | null = null;
  private lastFingerprint: string | null = null;
  private lastPageId: number | null = null;
  private runToken = 0;
  private entrySeq = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(deps: QuizSessionDeps) {
    this.intervalSeconds = deps.intervalSeconds ?? 3;
    this.mode = deps.mode ?? "dom";
    this.images = deps.images ?? "auto";
    this.providedClient = deps.client;
    this.runner = deps.runner ?? new LatestAgyRunner();
    this.emit = deps.emit;
  }

  private getClient(): QuizMcpCaller {
    if (this.providedClient) return this.providedClient;
    if (!this.client) {
      this.client = new ChromeMcpClient(resolveQuizMcpConfig(), 15);
    }
    return this.client;
  }

  getState(): QuizSessionState {
    return {
      status: this.status,
      targetUrl: this.targetUrl,
      page: this.page,
      current: this.current,
      history: [...this.history],
      error: this.error,
      intervalSeconds: this.intervalSeconds,
    };
  }

  private broadcastState(): void {
    this.emit({ type: "state", ...this.getState() });
  }

  private clearTimer(): void {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = null;
  }

  private fail(message: string): void {
    this.status = "error";
    this.error = message;
    this.broadcastState();
  }

  async start(rawUrl: string): Promise<void> {
    const clean = rawUrl.trim();
    if (!clean) {
      this.fail("Ingresa una URL o filtro válido para vigilar.");
      return;
    }
    this.runToken += 1;
    const token = this.runToken;
    this.clearTimer();
    await this.runner.cancel();

    this.targetUrl = clean;
    this.error = null;
    this.status = "connecting";
    this.lastFingerprint = null;
    this.lastPageId = null;
    this.broadcastState();

    try {
      const client = this.getClient();
      if (isHttpUrl(clean)) {
        const pages = parsePages(await client.callTool("list_pages", {}));
        const needle = clean.toLowerCase();
        if (!pages.some((p) => p.url.toLowerCase().includes(needle))) {
          await client.callTool("new_page", { url: clean });
        }
      }
    } catch (err) {
      if (token === this.runToken) {
        this.fail(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    if (token === this.runToken) await this.pollLoop(token);
  }

  async retry(): Promise<void> {
    if (this.targetUrl) await this.start(this.targetUrl);
  }

  async stop(): Promise<void> {
    this.runToken += 1;
    this.clearTimer();
    await this.runner.cancel();
    this.status = "idle";
    this.error = null;
    this.broadcastState();
  }

  async close(): Promise<void> {
    this.runToken += 1;
    this.clearTimer();
    await this.runner.cancel();
    await this.client?.close();
    await this.providedClient?.close();
    this.screenshots.close();
  }

  private onQaResult(token: number, snap: PageSnapshot, qa: QaAnswer, elapsed: number): void {
    if (token !== this.runToken) return;
    this.entrySeq += 1;
    const entry: QuizEntry = {
      id: `qa-${this.entrySeq}`,
      timestamp: nowStamp(),
      pageId: snap.pageId,
      title: snap.title,
      url: snap.url,
      source: snap.source,
      hasImage: Boolean(snap.screenshotPath),
      elapsedSeconds: Number(elapsed.toFixed(1)),
      question: qa.question,
      answer: qa.answer,
    };
    this.current = entry;
    this.page = metaOf(snap);
    this.history.unshift(entry);
    if (this.history.length > MAX_HISTORY) this.history.pop();
    this.status = "watching";
    this.error = null;
    this.emit({ type: "qa", entry });
    this.broadcastState();
  }

  private onQaError(token: number, fp: string, err: QuizAgyError): void {
    if (token !== this.runToken) return;
    if (this.lastFingerprint === fp) this.lastFingerprint = null;
    this.fail(`Error al consultar agy: ${err.message}`);
  }

  private async pollOnce(token: number): Promise<void> {
    if (!this.targetUrl) return;
    const client = this.getClient();
    const rawSnap = await readQuizPage(client, {
      urlMatch: this.targetUrl,
      mode: this.mode,
      stickyPageId: this.lastPageId,
    });
    if (token !== this.runToken) return;

    this.lastPageId = rawSnap.pageId;
    this.page = metaOf(rawSnap);
    const fp = computeFingerprint(rawSnap, true);
    if (fp === this.lastFingerprint) {
      if (this.status === "connecting") {
        this.status = "watching";
        this.broadcastState();
      }
      return;
    }

    this.lastFingerprint = fp;
    let snap = rawSnap;
    if (shouldCaptureScreenshot(rawSnap, this.images)) {
      try {
        const saved = await capturePageScreenshot(
          client,
          rawSnap,
          this.screenshots.nextPath(fp.slice(0, 8)),
        );
        this.screenshots.recordAndPrune(saved);
        snap = { ...rawSnap, screenshotPath: saved };
      } catch (err) {
        if (!(err instanceof QuizMcpError)) throw err;
        if (rawSnap.content.length < MIN_DOM_TEXT_CHARS) {
          this.lastFingerprint = null;
          this.fail(`No se pudo capturar la imagen de la página: ${err.message}`);
          return;
        }
      }
    }
    if (token !== this.runToken) return;

    this.page = metaOf(snap);
    this.status = "analyzing";
    this.error = null;
    this.broadcastState();
    this.runner.submit(snap, fp, {
      onResult: (s, qa, elapsed) => this.onQaResult(token, s, qa, elapsed),
      onError: (failedFp, err) => this.onQaError(token, failedFp, err),
    });
  }

  private async pollLoop(token: number): Promise<void> {
    try {
      await this.pollOnce(token);
    } catch (err) {
      if (token !== this.runToken) return;
      await this.client?.close();
      this.fail(
        err instanceof QuizMcpError
          ? `Chrome MCP: ${err.message}`
          : err instanceof Error
            ? err.message
            : String(err),
      );
    }
    if (token !== this.runToken) return;
    this.timer = setTimeout(() => {
      void this.pollLoop(token);
    }, this.intervalSeconds * 1000);
  }
}
