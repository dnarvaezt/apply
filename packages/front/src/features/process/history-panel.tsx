import type { VacancyProcess } from "@apply/shared";
import { useState } from "react";
import { LoadFailure, LoadingBlock } from "@/components/load-state";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { ReplySyncNotice } from "@/features/applications/reply-sync-notice";
import { useReplySyncStatus } from "@/features/applications/use-reply-sync-status";
import { isGmailEnabled } from "@/features/gmail/gmail-enabled";
import { MoveStatusDialog, type MoveTarget } from "./move-status-dialog";
import { StatusHistory } from "./status-history";
import { StatusStepper } from "./status-stepper";
import { useVacancyProcess } from "./use-vacancy-process";
import { VacancyStatusBadge } from "./vacancy-status-badge";

/**
 * Historial de la vacante (#92): estado actual con «Mover a…», los pasos del flujo y los
 * cambios de estado con su dirección y su nota.
 */
export function HistoryPanel({
  vacancyId,
  onMoved,
}: {
  vacancyId: string;
  /** Avisa el nuevo estado, para que el encabezado de la vacante lo refleje. */
  onMoved?: (state: Pick<VacancyProcess, "status" | "discardReason">) => void;
}) {
  const { load, reload, move } = useVacancyProcess(vacancyId);
  const [moveTarget, setMoveTarget] = useState<MoveTarget>(null);
  const syncStatus = useReplySyncStatus();

  if (load.state === "loading")
    return <LoadingBlock label="Cargando el historial…" className="h-64" />;
  if (load.state === "error") {
    return (
      <LoadFailure
        title="No se pudo cargar el historial"
        message={load.message}
        onRetry={() => void reload()}
      />
    );
  }

  const { process, channels } = load.data;
  return (
    <Card data-id="history-panel">
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2" data-id="history-panel__status">
          <CardTitle>Estado</CardTitle>
          <VacancyStatusBadge status={process.status} discardReason={process.discardReason} />
        </div>
        <MoveStatusDialog
          current={process.status}
          channels={channels}
          target={moveTarget}
          onTargetChange={setMoveTarget}
          onMove={async (req) => {
            const moved = await move(req);
            if (moved) onMoved?.({ status: req.to, discardReason: req.discardReason ?? null });
            return moved;
          }}
        />
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <StatusStepper process={process} onSelect={setMoveTarget} />
        <Separator />
        <div className="flex flex-col gap-4" data-id="history-panel__changes">
          {isGmailEnabled() && <ReplySyncNotice status={syncStatus} />}
          <StatusHistory history={process.history} channels={channels} />
        </div>
      </CardContent>
    </Card>
  );
}
