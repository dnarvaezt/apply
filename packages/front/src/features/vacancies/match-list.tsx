import type { RequirementMatch } from "@apply/shared";
import { FileSearch } from "lucide-react";
import { LEVEL_VARIANT } from "@/components/level-style";
import { Badge } from "@/components/reui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/** Requisitos con su nivel de match y, a la vista, la sección del perfil que lo respalda. */
export function MatchList({
  title,
  items,
  matches,
}: {
  title: string;
  items: string[];
  matches?: RequirementMatch[];
}) {
  if (items.length === 0) return null;
  const levels = items.map((item) => matches?.find((r) => r.requirement === item)?.level);
  // «Débil» es un hueco del perfil; fuerte y parcial cuentan como cubiertos.
  const covered = levels.filter((l) => l !== undefined && l !== "débil").length;
  const counted = matches !== undefined && levels.some((l) => l !== undefined);
  return (
    <Card data-id="match-list">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {title}
          {counted ? (
            <Badge
              variant="secondary"
              className="tabular-nums"
              aria-label={`${covered} de ${items.length} cubiertos`}
              data-id="match-list__count"
            >
              {covered}/{items.length}
            </Badge>
          ) : (
            <Badge variant="secondary">{items.length}</Badge>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col divide-y" aria-label={title}>
          {items.map((item) => {
            const m = matches?.find((r) => r.requirement === item);
            return (
              <li
                key={item}
                className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0 text-sm"
                data-id="match-list__item"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0 break-words">{item}</span>
                  {m && <Badge variant={LEVEL_VARIANT[m.level]}>{m.level}</Badge>}
                </div>
                {m && (
                  <span className="inline-flex items-start gap-1.5 text-xs text-muted-foreground">
                    <FileSearch className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 break-words">
                      {m.evidence
                        ? `Evidencia: ${m.evidence.file} › ${m.evidence.heading}`
                        : "Sin evidencia clara en tu perfil"}
                    </span>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
