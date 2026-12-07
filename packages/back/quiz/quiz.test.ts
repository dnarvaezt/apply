import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { LatestAgyRunner, parseAgyResponse } from "./agy.ts"
import type { QuizMcpCaller } from "./mcp-client.ts"
import { computeFingerprint, type PageSnapshot, parsePages, selectPage } from "./parse.ts"
import { attachQuizWebSocket, QUIZ_WS_PATH, quizRoutes } from "./routes.ts"
import { QuizSession } from "./session.ts"
import { computeAcceptKey, QuizWsHub } from "./ws-hub.ts"

function snap(partial: Partial<PageSnapshot> = {}): PageSnapshot {
  return {
    pageId: 1,
    title: "Quiz",
    url: "https://quiz.test/1",
    content: "Contenido suficiente para probar fingerprint",
    source: "dom",
    visualSignatures: [],
    viewportHeight: 800,
    scrollHeight: 800,
    ...partial,
  }
}

function nextWs(
  ws: WebSocket,
  predicate: (msg: Record<string, unknown>) => boolean,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("WS timeout")), 4000)
    const onMsg = (event: MessageEvent) => {
      const parsed = JSON.parse(String(event.data)) as Record<string, unknown>
      if (!predicate(parsed)) return
      clearTimeout(timer)
      ws.removeEventListener("message", onMsg)
      resolve(parsed)
    }
    ws.addEventListener("message", onMsg)
  })
}

describe("quiz backend", () => {
  it("parsePages, selectPage, computeFingerprint y parseAgyResponse funcionan", () => {
    const pages = parsePages(
      "## Pages\n1: Home (https://a.test) [selected]\n2: Exam (https://exam.test/1)",
    )
    expect(pages).toHaveLength(2)
    expect(selectPage(pages, { urlMatch: "exam.test" }).pageId).toBe(2)

    const a = snap({ content: "Tiempo restante: 10:00\n¿2+2?" })
    const b = snap({ content: "Tiempo restante: 09:42\n¿2+2?" })
    expect(computeFingerprint(a, true)).toBe(computeFingerprint(b, true))
    expect(computeFingerprint(a, false)).not.toBe(computeFingerprint(b, false))

    expect(parseAgyResponse('```json\n{"pregunta":"P","respuesta":"R"}\n```')).toMatchObject({
      question: "P",
      answer: "R",
    })
    expect(
      parseAgyResponse("**PREGUNTA**: ¿Capital de Francia?\n\n**RESPUESTA**: París"),
    ).toMatchObject({
      question: "¿Capital de Francia?",
      answer: "París",
    })
    const clockA = snap({ content: "  09:59  \n¿2+2?" })
    const clockB = snap({ content: "  08:12:03  \n¿2+2?" })
    expect(computeFingerprint(clockA, true)).toBe(computeFingerprint(clockB, true))
    expect(computeAcceptKey("dGhlIHNhbXBsZSBub25jZQ==")).toBe("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=")
  })

  it("expone rutas HTTP y transmite Q&A en vivo por WebSocket", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "apply-quiz-ws-"))
    const fakeAgy = path.join(dir, "fake-agy.mjs")
    writeFileSync(
      fakeAgy,
      `#!${process.execPath}\nprocess.stdout.write(JSON.stringify({ pregunta: "¿2+2?", respuesta: "4" }));\n`,
    )
    chmodSync(fakeAgy, 0o755)

    let openedUrl = ""
    const fakeMcp: QuizMcpCaller = {
      async callToolRaw(name, args) {
        return { content: [{ type: "text", text: await this.callTool(name, args) }] }
      },
      async callTool(name, args) {
        if (name === "list_pages") {
          return openedUrl
            ? `## Pages\n1: Quiz (${openedUrl}) [selected]`
            : "## Pages\n1: Home (https://home.test) [selected]"
        }
        if (name === "new_page") {
          openedUrl = String(args.url ?? "")
          return "ok"
        }
        if (name === "evaluate_script") {
          return JSON.stringify({
            visible: true,
            focused: true,
            url: openedUrl,
            title: "Quiz Live",
            text: "¿Cuánto es 2 + 2? A) 3 B) 4",
            inputs: "",
            images: "",
            frames: "",
            visuals: [],
            viewportHeight: 800,
            scrollHeight: 800,
          })
        }
        return ""
      },
      async close() {},
    }

    let session!: QuizSession
    const hub = new QuizWsHub({
      onConnect: (socket) => hub.send(socket, { type: "state", ...session.getState() }),
      onMessage: (msg) => {
        if (msg.type === "start") void session.start(msg.url)
        else if (msg.type === "stop") void session.stop()
        else if (msg.type === "retry") void session.retry()
      },
    })
    session = new QuizSession({
      intervalSeconds: 0.2,
      client: fakeMcp,
      runner: new LatestAgyRunner({ agyBinary: fakeAgy, timeoutSeconds: 10 }),
      emit: (m) => hub.broadcast(m),
    })

    const routes = quizRoutes({ session, port: 3001 })
    const infoRes = await routes.request("/quiz/ws-info")
    expect(await infoRes.json()).toEqual({ wsPort: 3001, wsPath: QUIZ_WS_PATH })

    const server = createServer((_req, res) => {
      res.writeHead(200)
      res.end("ok")
    })
    attachQuizWebSocket(server, hub)
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
    const port = (server.address() as AddressInfo).port
    const ws = new WebSocket(`ws://127.0.0.1:${port}${QUIZ_WS_PATH}`)

    try {
      const initial = await nextWs(ws, (m) => m.type === "state")
      expect(initial.status).toBe("idle")

      const qaPromise = nextWs(ws, (m) => m.type === "qa")
      ws.send(JSON.stringify({ type: "start", url: "https://quiz.test/live" }))
      const qa = await qaPromise
      expect(openedUrl).toBe("https://quiz.test/live")
      expect(qa.entry).toMatchObject({ question: "¿2+2?", answer: "4" })

      const stopPromise = nextWs(ws, (m) => m.type === "state" && m.status === "idle")
      ws.send(JSON.stringify({ type: "stop" }))
      await stopPromise
    } finally {
      ws.close()
      hub.closeAll()
      await session.close()
      await new Promise<void>((r) => server.close(() => r()))
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
