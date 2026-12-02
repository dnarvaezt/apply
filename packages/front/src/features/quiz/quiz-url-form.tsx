import type { QuizSessionStatus } from "@apply/shared";
import { Play, Square } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export interface QuizUrlFormProps {
  status: QuizSessionStatus;
  targetUrl: string | null;
  wsConnected: boolean;
  onStart: (url: string) => boolean;
  onStop: () => void;
}

export function QuizUrlForm({ status, targetUrl, wsConnected, onStart, onStop }: QuizUrlFormProps) {
  const [url, setUrl] = useState(targetUrl ?? "");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (targetUrl && !url && document.activeElement !== inputRef.current) {
      setUrl(targetUrl);
    }
  }, [targetUrl, url]);

  const busy = status === "connecting";
  const active = status !== "idle";

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const clean = url.trim();
    if (!clean) {
      setFieldError("Ingresa la URL del cuestionario o un filtro de pestaña.");
      inputRef.current?.focus();
      return;
    }
    setFieldError(null);
    onStart(clean);
  };

  return (
    <Card data-id="quiz-url-form">
      <CardContent>
        <form
          onSubmit={handleSubmit}
          noValidate
          className="flex flex-col gap-3"
          data-id="quiz-url-form__form"
        >
          <Label htmlFor="quiz-target-url" className="text-sm font-medium">
            URL del cuestionario o filtro de pestaña
          </Label>
          <div
            className="flex flex-col gap-2 sm:flex-row sm:items-center"
            data-id="quiz-url-form__row"
          >
            <Input
              ref={inputRef}
              id="quiz-target-url"
              name="url"
              type="url"
              inputMode="url"
              autoComplete="url"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              onBlur={() => {
                if (url.trim()) setFieldError(null);
              }}
              placeholder="https://ejemplo.com/cuestionario"
              aria-invalid={fieldError ? "true" : undefined}
              aria-describedby={fieldError ? "quiz-url-error" : undefined}
              className="min-h-11 text-base sm:flex-1"
            />
            <div className="flex flex-wrap gap-2" data-id="quiz-url-form__actions">
              <Button
                type="submit"
                disabled={busy || !wsConnected}
                className="min-h-11 px-4"
                data-id="quiz-url-form__submit"
              >
                <Play aria-hidden="true" />
                {busy ? "Conectando…" : "Vigilar URL"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={!active}
                onClick={onStop}
                className="min-h-11 px-4"
                data-id="quiz-url-form__stop"
              >
                <Square aria-hidden="true" />
                Detener
              </Button>
            </div>
          </div>
          {fieldError && (
            <p
              id="quiz-url-error"
              role="alert"
              className="text-sm text-destructive"
              data-id="quiz-url-form__error"
            >
              {fieldError}
            </p>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
