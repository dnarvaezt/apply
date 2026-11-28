import { LoadFailure } from "@/components/load-state";
import { Skeleton } from "@/components/ui/skeleton";
import { GmailConnectionView } from "./gmail-connection-view";
import { useGmailConnection } from "./use-gmail-connection";

/** Pestaña de Gmail: conexión de la cuenta que envía y detecta respuestas. */
export function GmailPage() {
  const { load, waitingUrl, timedOut, reload, connect } = useGmailConnection();

  if (load.state === "loading") {
    return (
      <div
        className="flex max-w-2xl flex-col gap-3 rounded-xl border p-6"
        aria-busy="true"
        data-id="gmail-page"
      >
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-4 w-full" />
        <span className="sr-only" role="status">
          Consultando Gmail…
        </span>
      </div>
    );
  }

  if (load.state === "error") {
    return (
      <div className="max-w-2xl" data-id="gmail-page">
        <LoadFailure
          title="No se pudo consultar el estado de Gmail"
          message={load.message}
          onRetry={() => void reload()}
        />
      </div>
    );
  }

  return (
    <div data-id="gmail-page">
      <GmailConnectionView
        status={load.status}
        waitingUrl={waitingUrl}
        timedOut={timedOut}
        onConnect={() => void connect()}
      />
    </div>
  );
}
