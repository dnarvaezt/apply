import type { QuizClientMessage, QuizServerMessage, QuizSessionState } from "@apply/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";

export type WsConnectionState = "connecting" | "connected" | "reconnecting";

const INITIAL_SESSION: QuizSessionState = {
  status: "idle",
  targetUrl: null,
  page: null,
  current: null,
  history: [],
  error: null,
  intervalSeconds: 3,
};

async function resolveWsUrl(): Promise<string> {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  try {
    const info = await api.quiz.wsInfo();
    return `${proto}//${window.location.hostname}:${info.wsPort}${info.wsPath}`;
  } catch {
    return `${proto}//${window.location.hostname}:3001/api/quiz/ws`;
  }
}

export function useQuizWs() {
  const [wsState, setWsState] = useState<WsConnectionState>("connecting");
  const [session, setSession] = useState<QuizSessionState>(INITIAL_SESSION);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [socketError, setSocketError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const disposedRef = useRef(false);
  const reconnectMsRef = useRef(1000);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    disposedRef.current = false;

    const connect = async () => {
      if (disposedRef.current) return;
      setWsState((prev) => (prev === "connected" ? "reconnecting" : prev));
      const url = await resolveWsUrl();
      if (disposedRef.current) return;

      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.addEventListener("open", () => {
        if (disposedRef.current) return;
        reconnectMsRef.current = 1000;
        setWsState("connected");
        setSocketError(null);
      });

      ws.addEventListener("message", (event) => {
        if (disposedRef.current) return;
        try {
          const msg = JSON.parse(String(event.data)) as QuizServerMessage;
          if (msg.type === "qa") {
            setSelectedId(msg.entry.id);
          } else if (msg.type === "state") {
            const { type: _type, ...next } = msg;
            setSession(next);
          }
        } catch {
          // ignorar frames malformados
        }
      });

      ws.addEventListener("close", () => {
        if (disposedRef.current) return;
        setWsState("reconnecting");
        const delay = reconnectMsRef.current;
        reconnectMsRef.current = Math.min(delay * 2, 8000);
        timerRef.current = setTimeout(() => void connect(), delay);
      });
    };

    void connect();

    return () => {
      disposedRef.current = true;
      if (timerRef.current) clearTimeout(timerRef.current);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, []);

  const send = useCallback((payload: QuizClientMessage): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setSocketError("WebSocket desconectado. Esperando reconexión automática…");
      return false;
    }
    setSocketError(null);
    ws.send(JSON.stringify(payload));
    return true;
  }, []);

  const start = useCallback(
    (url: string) => {
      setSelectedId(null);
      return send({ type: "start", url });
    },
    [send],
  );

  const stop = useCallback(() => send({ type: "stop" }), [send]);
  const retry = useCallback(() => send({ type: "retry" }), [send]);

  const activeEntry =
    (selectedId ? session.history.find((item) => item.id === selectedId) : null) ?? session.current;

  return {
    wsState,
    session,
    activeEntry,
    socketError,
    start,
    stop,
    retry,
    selectEntry: setSelectedId,
  };
}
