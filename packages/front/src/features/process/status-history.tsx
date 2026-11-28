import type { Channel, StatusChange } from "@apply/shared";
import { ArrowRight } from "lucide-react";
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

const formatter = new Intl.DateTimeFormat("es", { dateStyle: "medium", timeStyle: "short" });

/** Historial de cambios de estado, del más reciente al más antiguo, con su nota. */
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
        Historial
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
