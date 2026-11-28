import type { DiscardReason, VacancyStatus } from "@apply/shared";
import { Badge, type BadgeProps } from "@/components/reui/badge";
import { STATUS_TONE, type StatusTone, statusText } from "./process-labels";

const TONE_VARIANT: Record<StatusTone, BadgeProps["variant"]> = {
  idle: "secondary",
  progress: "info-light",
  positive: "success-light",
  negative: "destructive-light",
};

/** Estado de la vacante con la variante de su tono y, si se descartó, el motivo. */
export function VacancyStatusBadge({
  status,
  discardReason = null,
}: {
  status: VacancyStatus;
  discardReason?: DiscardReason | null;
}) {
  return (
    <Badge variant={TONE_VARIANT[STATUS_TONE[status]]} data-id="vacancy-status-badge">
      {statusText(status, discardReason)}
    </Badge>
  );
}
