import type { MatchLevel, MatchReport, Vacancy } from "@apply/shared";
import { LEVEL_VARIANT } from "@/components/level-style";
import { Badge } from "@/components/reui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { MatchList } from "./match-list";

const LEVELS: MatchLevel[] = ["fuerte", "parcial", "débil"];

/** Match del perfil con la vacante: cobertura de obligatorios, conteo por nivel y evidencia. */
export function MatchOverview({
  vacancy,
  match,
  matching,
}: {
  vacancy: Pick<Vacancy, "mustHave" | "niceToHave">;
  match: MatchReport | null;
  matching: boolean;
}) {
  const coverage = match ? `${Math.round(match.coverage * 100)}%` : "—";
  const count = (level: MatchLevel) =>
    match?.requirements.filter((r) => r.level === level).length ?? 0;
  return (
    <div className="flex flex-col gap-4" data-id="match-overview">
      <Card data-id="match-overview__summary">
        <CardHeader>
          <CardTitle>Información de match</CardTitle>
          <CardDescription>
            Estimación por similitud semántica con tu perfil. Lo “débil” son huecos: agrégalo a tu
            perfil si de verdad lo tienes.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <section aria-label="Cobertura" className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className="font-medium">Cobertura de requisitos obligatorios</span>
              <span className="text-2xl font-semibold tabular-nums">
                {matching ? "calculando…" : coverage}
              </span>
            </div>
            <Progress value={match ? match.coverage * 100 : 0} />
          </section>
          {match && (
            <ul
              className="grid grid-cols-3 gap-2"
              aria-label="Requisitos por nivel"
              data-id="match-overview__levels"
            >
              {LEVELS.map((level) => (
                <li
                  key={level}
                  className="flex flex-col items-start gap-1 rounded-lg border p-2 sm:flex-row sm:items-center sm:justify-between"
                >
                  <Badge variant={LEVEL_VARIANT[level]}>{level}</Badge>
                  <span className="text-lg font-semibold tabular-nums">{count(level)}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2" data-id="match-overview__lists">
        <MatchList title="Obligatorios" items={vacancy.mustHave} matches={match?.requirements} />
        <MatchList title="Deseables" items={vacancy.niceToHave} matches={match?.requirements} />
      </div>
    </div>
  );
}
