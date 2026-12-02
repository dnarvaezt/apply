import type { QuizEntry, QuizPageMeta, QuizSessionStatus } from "@apply/shared";
import { Check, CircleHelp, Copy } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/reui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export interface QuizQaCardProps {
  status: QuizSessionStatus;
  targetUrl: string | null;
  page: QuizPageMeta | null;
  entry: QuizEntry | null;
}

export function QuizQaCard({ status, targetUrl, page, entry }: QuizQaCardProps) {
  const [copied, setCopied] = useState(false);

  const isLoading = (status === "connecting" || status === "analyzing") && !entry;

  if (isLoading) {
    return (
      <Card aria-busy="true" data-id="quiz-qa-card">
        <CardHeader data-id="quiz-qa-card__loading-header">
          <CardTitle>Analizando cuestionario…</CardTitle>
          <CardDescription className="break-words">
            {page?.title || page?.url || targetUrl || "Leyendo la pestaña en Chrome…"}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4" data-id="quiz-qa-card__skeleton">
          <div className="flex flex-col gap-2 rounded-lg border p-4">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
          <div className="flex flex-col gap-2 rounded-lg border border-success/30 bg-success/10 p-4">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-6 w-3/4" />
          </div>
          <span className="sr-only" role="status">
            Leyendo y respondiendo el cuestionario…
          </span>
        </CardContent>
      </Card>
    );
  }

  if (!entry) {
    return (
      <div data-id="quiz-qa-card">
        <EmptyState title="Sin cuestionario activo" icon={CircleHelp}>
          Ingresa la URL arriba y pulsa «Vigilar URL». Si la pestaña no está abierta en Chrome, se
          abrirá automáticamente y recibirás cada pregunta y respuesta aquí en vivo.
        </EmptyState>
      </div>
    );
  }

  const sourceLabel = entry.hasImage ? `${entry.source}+imagen` : entry.source;

  const copyAnswer = async () => {
    try {
      await navigator.clipboard.writeText(entry.answer);
      setCopied(true);
      toast.success("Respuesta copiada al portapapeles");
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("No se pudo copiar la respuesta");
    }
  };

  return (
    <Card aria-live="polite" data-id="quiz-qa-card">
      <CardHeader data-id="quiz-qa-card__header">
        <div className="flex flex-col gap-1" data-id="quiz-qa-card__title-wrap">
          <CardTitle>Pregunta y respuesta actual</CardTitle>
          <CardDescription className="break-words">
            Tab #{entry.pageId} · {sourceLabel} · {entry.elapsedSeconds}s · {entry.timestamp} ·{" "}
            {entry.title || entry.url}
          </CardDescription>
        </div>
        <CardAction>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-9"
            onClick={() => void copyAnswer()}
            data-id="quiz-qa-card__copy"
          >
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? "Copiada" : "Copiar respuesta"}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4" data-id="quiz-qa-card__body">
        {status === "analyzing" && (
          <Badge
            variant="warning-light"
            radius="full"
            role="status"
            data-id="quiz-qa-card__updating"
          >
            Actualizando con el último cambio…
          </Badge>
        )}
        <div
          className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-4"
          data-id="quiz-qa-card__question"
        >
          <span className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
            Pregunta
          </span>
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed sm:text-base">
            {entry.question}
          </p>
        </div>
        <div
          className="flex flex-col gap-2 rounded-lg border border-success/40 bg-success/10 p-4"
          data-id="quiz-qa-card__answer"
        >
          <span className="text-xs font-semibold tracking-wider text-success-foreground uppercase dark:text-success">
            Respuesta
          </span>
          <p className="whitespace-pre-wrap break-words text-base font-semibold leading-relaxed sm:text-lg">
            {entry.answer}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
