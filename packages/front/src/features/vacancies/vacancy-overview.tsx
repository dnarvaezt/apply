import type { Vacancy } from "@apply/shared";
import {
  CalendarDays,
  CircleCheck,
  CircleDot,
  ExternalLink,
  ListChecks,
  type LucideIcon,
  UserRound,
} from "lucide-react";
import { Badge } from "@/components/reui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { describePostedAt } from "./poster-form";

/** La vacante: resumen, quién la publicó, requisitos, responsabilidades y palabras clave. */
export function VacancyOverview({ vacancy }: { vacancy: Vacancy }) {
  return (
    <div className="flex flex-col gap-4" data-id="vacancy-overview">
      <Card data-id="vacancy-overview__summary">
        <CardHeader>
          <CardTitle>Resumen</CardTitle>
          <CardDescription>
            <PostedBy vacancy={vacancy} />
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="max-w-prose text-sm leading-relaxed">{vacancy.summary}</p>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2" data-id="vacancy-overview__requirements">
        <ItemList title="Obligatorios" icon={CircleCheck} items={vacancy.mustHave} />
        <ItemList title="Deseables" icon={CircleDot} items={vacancy.niceToHave} />
      </div>
      <ItemList title="Responsabilidades" icon={ListChecks} items={vacancy.responsibilities} />

      {vacancy.keywords.length > 0 && (
        <Card data-id="vacancy-overview__keywords">
          <CardHeader>
            <CardTitle>Palabras clave</CardTitle>
            <CardDescription>Lo que conviene que aparezca tal cual en tu CV.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-wrap gap-1.5" aria-label="Palabras clave">
              {vacancy.keywords.map((k) => (
                <li key={k}>
                  <Badge variant="outline">{k}</Badge>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** Cuándo se publicó y quién: nombre con enlace a su perfil y su cargo, en dos líneas como máximo. */
function PostedBy({ vacancy }: { vacancy: Vacancy }) {
  return (
    <section
      aria-label="Publicación"
      className="flex flex-col gap-1"
      data-id="vacancy-overview__posted"
    >
      <span className="inline-flex items-center gap-1.5">
        <CalendarDays className="size-4 shrink-0" aria-hidden="true" />
        {describePostedAt(vacancy)}
      </span>
      {vacancy.posterName && (
        <span className="inline-flex min-w-0 items-start gap-1.5">
          <UserRound className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span className="line-clamp-2 min-w-0 break-words">
            {vacancy.posterProfileUrl ? (
              <a
                href={vacancy.posterProfileUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-2"
              >
                {vacancy.posterName} <ExternalLink className="size-3" aria-hidden="true" />
              </a>
            ) : (
              <span className="font-medium text-foreground">{vacancy.posterName}</span>
            )}
            {vacancy.posterTitle && ` · ${vacancy.posterTitle}`}
          </span>
        </span>
      )}
    </section>
  );
}

function ItemList({
  title,
  icon: Icon,
  items,
}: {
  title: string;
  icon: LucideIcon;
  items: string[];
}) {
  if (items.length === 0) return null;
  return (
    <Card data-id="vacancy-overview__list">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {title}
          <Badge variant="secondary">{items.length}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col gap-2 text-sm" aria-label={title}>
          {items.map((item) => (
            <li key={item} className="flex items-start gap-2">
              <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 break-words">{item}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
