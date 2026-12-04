import type { Vacancy } from "@apply/shared";
import {
  Banknote,
  Building2,
  ExternalLink,
  Languages,
  Laptop,
  type LucideIcon,
  MapPin,
  TrendingUp,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { MODALITY_LABEL } from "./vacancy-form";

const LANGUAGE_LABEL: Record<Vacancy["language"], string> = { es: "Español", en: "Inglés" };

/** Nombre legible de la plataforma: `linkedin` → `Linkedin`. */
const platformName = (slug: string) => slug.charAt(0).toUpperCase() + slug.slice(1);

/** Empresa, ubicación, seniority, idioma y enlace a la publicación original. */
export function VacancyMeta({ vacancy }: { vacancy: Vacancy }) {
  return (
    <ul
      className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-muted-foreground"
      aria-label="Datos de la vacante"
      data-id="vacancy-meta"
    >
      {(vacancy.companyId !== null || vacancy.company) && (
        <MetaItem icon={Building2}>
          {vacancy.companyId !== null ? (
            <Link
              href={`/companies/${encodeURIComponent(vacancy.companyId)}`}
              className="font-medium text-foreground underline underline-offset-2"
              data-id="vacancy-meta__company-link"
            >
              {vacancy.company}
            </Link>
          ) : (
            <span className="font-medium text-foreground">{vacancy.company}</span>
          )}
        </MetaItem>
      )}
      {vacancy.location && <MetaItem icon={MapPin}>{vacancy.location}</MetaItem>}
      {vacancy.modality && <MetaItem icon={Laptop}>{MODALITY_LABEL[vacancy.modality]}</MetaItem>}
      {vacancy.salary && <MetaItem icon={Banknote}>{vacancy.salary}</MetaItem>}
      {vacancy.seniority && <MetaItem icon={TrendingUp}>{vacancy.seniority}</MetaItem>}
      <MetaItem icon={Languages}>{LANGUAGE_LABEL[vacancy.language]}</MetaItem>
      <li className="inline-flex items-center">
        {vacancy.sourceUrl ? (
          <a
            href={vacancy.sourceUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-6 items-center gap-1 text-foreground underline underline-offset-2"
          >
            Ver en {platformName(vacancy.platform)}{" "}
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
        ) : (
          <span>Fuente: {platformName(vacancy.platform)}</span>
        )}
      </li>
    </ul>
  );
}

function MetaItem({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <li className="inline-flex min-w-0 items-center gap-1.5">
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{children}</span>
    </li>
  );
}
