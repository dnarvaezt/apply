import type { QuizSessionStatus } from "@apply/shared";
import { LoadFailure } from "@/components/load-state";
import { Badge, type BadgeProps } from "@/components/reui/badge";
import { QuizHistoryList } from "./quiz-history-list";
import { QuizQaCard } from "./quiz-qa-card";
import { QuizUrlForm } from "./quiz-url-form";
import { useQuizWs, type WsConnectionState } from "./use-quiz-ws";

type BadgeVariant = NonNullable<BadgeProps["variant"]>;

const WS_BADGE: Record<WsConnectionState, { label: string; variant: BadgeVariant }> = {
  connecting: { label: "WS: Conectando", variant: "warning-light" },
  connected: { label: "WS: Conectado", variant: "success-light" },
  reconnecting: { label: "WS: Reconectando…", variant: "warning-light" },
};

const SESSION_BADGE: Record<QuizSessionStatus, { label: string; variant: BadgeVariant }> = {
  idle: { label: "En espera", variant: "secondary" },
  connecting: { label: "Conectando pestaña…", variant: "warning-light" },
  watching: { label: "Vigilando en vivo", variant: "success-light" },
  analyzing: { label: "Analizando cambio…", variant: "warning-light" },
  error: { label: "Error", variant: "destructive-light" },
};

/** Vista principal de cuestionarios en vivo vía WebSocket + Chrome MCP. */
export function QuizPage() {
  const { wsState, session, activeEntry, socketError, start, stop, retry, selectEntry } =
    useQuizWs();
  const wsBadge = WS_BADGE[wsState];
  const sessionBadge = SESSION_BADGE[session.status];
  const errorMessage = socketError ?? session.error;

  return (
    <div className="flex flex-col gap-4" data-id="quiz-page">
      <div className="flex flex-wrap items-start justify-between gap-3" data-id="quiz-page__header">
        <div className="flex flex-col gap-1" data-id="quiz-page__intro">
          <h2 className="text-xl font-semibold tracking-tight">Cuestionarios en vivo</h2>
          <p className="text-sm text-muted-foreground">
            Ingresa la URL del cuestionario para recibir preguntas y respuestas en tiempo real por
            WebSocket.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2" data-id="quiz-page__badges">
          <Badge variant={wsBadge.variant} size="lg" radius="full" role="status">
            {wsBadge.label}
          </Badge>
          <Badge variant={sessionBadge.variant} size="lg" radius="full" role="status">
            {sessionBadge.label}
          </Badge>
        </div>
      </div>

      <QuizUrlForm
        status={session.status}
        targetUrl={session.targetUrl}
        wsConnected={wsState === "connected"}
        onStart={start}
        onStop={() => void stop()}
      />

      {errorMessage && (
        <div data-id="quiz-page__error">
          <LoadFailure
            title="No se pudo actualizar el cuestionario"
            message={errorMessage}
            onRetry={() => void retry()}
          />
        </div>
      )}

      <div
        className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"
        data-id="quiz-page__grid"
      >
        <QuizQaCard
          status={session.status}
          targetUrl={session.targetUrl}
          page={session.page}
          entry={activeEntry}
        />
        <QuizHistoryList
          history={session.history}
          activeId={activeEntry?.id ?? null}
          onSelect={selectEntry}
        />
      </div>
    </div>
  );
}
