import type { QuizEntry } from "@apply/shared";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export interface QuizHistoryListProps {
  history: readonly QuizEntry[];
  activeId: string | null;
  onSelect: (id: string) => void;
}

export function QuizHistoryList({ history, activeId, onSelect }: QuizHistoryListProps) {
  return (
    <Card data-id="quiz-history-list">
      <CardHeader data-id="quiz-history-list__header">
        <CardTitle>Historial reciente</CardTitle>
        <CardDescription>
          {history.length === 0
            ? "Todavía no hay respuestas en esta sesión."
            : `${history.length} ${history.length === 1 ? "respuesta" : "respuestas"} registradas`}
        </CardDescription>
      </CardHeader>
      {history.length > 0 && (
        <CardContent data-id="quiz-history-list__content">
          <ul className="flex flex-col gap-2" data-id="quiz-history-list__items">
            {history.map((item) => {
              const selected = item.id === activeId;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(item.id)}
                    aria-current={selected ? "true" : undefined}
                    className={cn(
                      "flex min-h-11 w-full flex-col gap-1 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selected
                        ? "border-primary bg-primary/5"
                        : "border-border bg-background hover:bg-muted/50",
                    )}
                    data-id="quiz-history-list__item"
                  >
                    <span className="truncate text-sm font-medium">{item.question}</span>
                    <span className="truncate text-xs font-medium text-success-foreground dark:text-success">
                      {item.answer}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {item.timestamp} · {item.elapsedSeconds}s
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </CardContent>
      )}
    </Card>
  );
}
