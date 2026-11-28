import type { Channel, StatusChange } from "@apply/shared";
import { ArrowLeft, ArrowRight, Ban, type LucideIcon, Play, RotateCcw } from "lucide-react";
import { Badge, type BadgeProps } from "@/components/reui/badge";
import {
  Timeline,
  TimelineContent,
  TimelineDate,
  TimelineHeader,
  TimelineIndicator,
  TimelineItem,
  TimelineSeparator,
  TimelineTitle,
} from "@/components/reui/timeline";
import { channelLabel } from "@/features/applications/pipeline";
import { STATUS_LABEL, statusText } from "./process-labels";
import { type MoveDirection, moveDirection } from "./status-flow";

/** Cómo se lee cada dirección del cambio dentro del flujo. */
const DIRECTION: Record<
  MoveDirection,
  { label: string; icon: LucideIcon; variant: BadgeProps["variant"] }
> = {
  start: { label: "Inicio", icon: Play, variant: "secondary" },
  forward: { label: "Avanza", icon: ArrowRight, variant: "success-light" },
  backward: { label: "Retrocede", icon: ArrowLeft, variant: "warning-light" },
  discard: { label: "Descarta", icon: Ban, variant: "destructive-light" },
  reopen: { label: "Reabre", icon: RotateCcw, variant: "info-light" },
};

const formatter = new Intl.DateTimeFormat("es", { dateStyle: "medium", timeStyle: "short" });

/** Cambios de estado, del más reciente al más antiguo, con su dirección en el flujo y su nota. */
export function StatusHistory({
  history,
  channels,
}: {
  history: StatusChange[];
  channels: Channel[];
}) {
  return (
    <section
      className="flex flex-col gap-3"
      data-id="status-history"
      aria-labelledby="history-title"
    >
      <h3 id="history-title" className="font-medium">
        Cambios de estado
      </h3>
      {history.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Sin cambios todavía: la vacante sigue en «{STATUS_LABEL.to_apply}».
        </p>
      ) : (
        <Timeline
          value={history.length}
          render={<ol />}
          className="ps-6"
          data-id="status-history__list"
        >
          {history.map((change, index) => (
            <TimelineItem
              key={change.id}
              step={index + 1}
              render={<li />}
              className="text-sm"
              data-id="status-history__item"
            >
              <TimelineHeader>
                <TimelineSeparator />
                <TimelineDate>
                  <time dateTime={change.occurredAt}>
                    {formatter.format(new Date(change.occurredAt))}
                  </time>
                  {change.channel && ` · ${channelLabel(channels, change.channel)}`}
                  {change.source === "auto" && " · automático"}
                </TimelineDate>
                <TimelineTitle className="flex flex-wrap items-center gap-1.5">
                  {change.from && (
                    <>
                      <span className="text-muted-foreground">{STATUS_LABEL[change.from]}</span>
                      <ArrowRight className="size-3.5" aria-label="a" />
                    </>
                  )}
                  <span>{statusText(change.to, change.discardReason)}</span>
                  <DirectionBadge direction={moveDirection(change)} />
                </TimelineTitle>
                <TimelineIndicator />
              </TimelineHeader>
              {change.note && (
                <TimelineContent className="whitespace-pre-wrap">{change.note}</TimelineContent>
              )}
            </TimelineItem>
          ))}
        </Timeline>
      )}
    </section>
  );
}

function DirectionBadge({ direction }: { direction: MoveDirection }) {
  const { label, icon: Icon, variant } = DIRECTION[direction];
  return (
    <Badge variant={variant} data-id="status-history__direction">
      <Icon aria-hidden="true" />
      {label}
    </Badge>
  );
}
