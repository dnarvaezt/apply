import { CircleAlert, RotateCw } from "lucide-react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/reui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** Esqueleto mientras carga; `label` lo anuncia a los lectores de pantalla. */
export function LoadingBlock({ label, className }: { label?: string; className?: string }) {
  return (
    <Skeleton aria-busy="true" className={cn("h-40 rounded-xl", className)} data-id="loading-block">
      {label && (
        <span className="sr-only" role="status">
          {label}
        </span>
      )}
    </Skeleton>
  );
}

/** Error de carga con su motivo y un botón para reintentar. */
export function LoadFailure({
  title,
  message,
  onRetry,
}: {
  title: string;
  message: string;
  onRetry: () => void;
}) {
  return (
    <Alert variant="destructive" data-id="load-failure">
      <CircleAlert />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
      <AlertAction>
        <Button variant="outline" size="sm" onClick={onRetry}>
          <RotateCw /> Reintentar
        </Button>
      </AlertAction>
    </Alert>
  );
}
