import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { QuizWsInfo } from "@apply/shared";
import { Hono } from "hono";
import type { QuizSession } from "./session.ts";
import type { QuizWsHub } from "./ws-hub.ts";

export const QUIZ_WS_PATH = "/api/quiz/ws";

export function quizRoutes(deps: { session: QuizSession; port: number }): Hono {
  const app = new Hono();
  app.get("/quiz/status", (c) => c.json(deps.session.getState()));
  app.get("/quiz/ws-info", (c) => c.json<QuizWsInfo>({ wsPort: deps.port, wsPath: QUIZ_WS_PATH }));
  return app;
}

type UpgradeableServer = {
  on: (
    event: "upgrade",
    listener: (req: IncomingMessage, socket: Duplex, head: Buffer) => void,
  ) => unknown;
};

export function attachQuizWebSocket(server: UpgradeableServer, hub: QuizWsHub): void {
  server.on("upgrade", (req, socket, head) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    if (pathname !== QUIZ_WS_PATH) {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }
    hub.handleUpgrade(req, socket, head);
  });
}
