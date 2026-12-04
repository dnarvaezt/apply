import {
  VACANCY_SORTS,
  VACANCY_STATUSES,
  type VacancyArchivedFilter,
  type VacancySort,
  type VacancyStatus,
} from "@apply/shared";
import { Briefcase, FileText, Plus, Search } from "lucide-react";
import Link from "next/link";
import { useCallback, useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { LoadFailure, LoadingBlock } from "@/components/load-state";
import { Badge } from "@/components/reui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelectOption } from "@/components/ui/native-select";
import { SelectField } from "@/features/applications/select-field";
import { STATUS_LABEL } from "@/features/process/process-labels";
import { VacancyStatusBadge } from "@/features/process/vacancy-status-badge";
import { api } from "@/lib/api";
import { useLoad } from "@/lib/use-load";
import { matchesSearch, matchesStatus, toVacancyRows, type VacancyRow } from "./vacancy-rows";

const SORT_LABEL: Record<VacancySort, string> = {
  recent: "Más recientes",
  oldest: "Más antiguas",
  company: "Empresa (A-Z)",
  title: "Título (A-Z)",
  status: "Estado",
};

const NEW_VACANCY = (
  <Link href="/vacancies/new" className={buttonVariants()}>
    <Plus /> Nueva vacante
  </Link>
);

/** Todas las vacantes ingresadas, con filtros de archivado/estado, ordenamiento y sus CVs. */
export function VacancyListPage() {
  const [archived, setArchived] = useState<VacancyArchivedFilter>("active");
  const [sort, setSort] = useState<VacancySort>("recent");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<VacancyStatus | "">("");

  const fetcher = useCallback(async () => {
    const queryParams = archived === "active" && sort === "recent" ? undefined : { archived, sort };
    const [vacancies, cvs] = await Promise.all([api.vacancies.list(queryParams), api.cvs.list()]);
    return toVacancyRows(vacancies, cvs);
  }, [archived, sort]);
  const { load, reload } = useLoad(fetcher);

  return (
    <div className="flex flex-col gap-6" data-id="vacancy-list">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">Vacantes</h2>
          <p className="text-sm text-muted-foreground">
            {load.state === "ready"
              ? `${load.data.length} ingresadas`
              : "Las vacantes que analizaste, su CV y tu postulación."}
          </p>
        </div>
        {NEW_VACANCY}
      </header>

      <div className="flex flex-wrap items-end gap-3" data-id="vacancy-list__archive-controls">
        <SelectField
          id="vacancy-archived-filter"
          label="Mostrar"
          value={archived}
          onChange={(next) => setArchived(next as VacancyArchivedFilter)}
        >
          <NativeSelectOption value="active">Activas</NativeSelectOption>
          <NativeSelectOption value="archived">Archivadas</NativeSelectOption>
          <NativeSelectOption value="all">Todas</NativeSelectOption>
        </SelectField>
        <SelectField
          id="vacancy-sort-select"
          label="Orden"
          value={sort}
          onChange={(next) => setSort(next as VacancySort)}
        >
          {VACANCY_SORTS.map((option) => (
            <NativeSelectOption key={option} value={option}>
              {SORT_LABEL[option]}
            </NativeSelectOption>
          ))}
        </SelectField>
      </div>

      {load.state === "loading" && <LoadingBlock label="Cargando vacantes…" />}
      {load.state === "error" && (
        <LoadFailure
          title="No se pudieron cargar las vacantes"
          message={load.message}
          onRetry={() => void reload()}
        />
      )}
      {load.state === "ready" &&
        (load.data.length === 0 ? (
          archived === "archived" ? (
            <EmptyState title="No hay vacantes archivadas">
              Cuando archives una vacante aparecerá aquí para que puedas consultarla o restaurarla.
            </EmptyState>
          ) : (
            <EmptyState title="Aún no hay vacantes">
              <p className="mb-3">Pega una vacante, su URL o una captura y Claude la analiza.</p>
              {NEW_VACANCY}
            </EmptyState>
          )
        ) : (
          <VacancyGrid
            rows={load.data}
            query={query}
            onQuery={setQuery}
            status={status}
            onStatus={setStatus}
          />
        ))}
    </div>
  );
}

function VacancyGrid({
  rows,
  query,
  onQuery,
  status,
  onStatus,
}: {
  rows: VacancyRow[];
  query: string;
  onQuery: (q: string) => void;
  status: VacancyStatus | "";
  onStatus: (status: VacancyStatus | "") => void;
}) {
  const visible = rows.filter((r) => matchesSearch(r, query) && matchesStatus(r, status));
  const count = (s: VacancyStatus) => rows.filter((r) => r.vacancy.status === s).length;
  return (
    <>
      <div className="flex flex-wrap items-end gap-3" data-id="vacancy-list__filters">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Buscar vacantes"
            placeholder="Buscar por título o empresa…"
            className="pl-8"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
          />
        </div>
        <SelectField
          id="vacancy-status-filter"
          label="Estado"
          value={status}
          onChange={(s) => onStatus(s as VacancyStatus | "")}
        >
          <NativeSelectOption value="">Todos ({rows.length})</NativeSelectOption>
          {VACANCY_STATUSES.map((s) => (
            <NativeSelectOption key={s} value={s}>
              {STATUS_LABEL[s]} ({count(s)})
            </NativeSelectOption>
          ))}
        </SelectField>
      </div>
      {visible.length === 0 ? (
        <EmptyState title="Ninguna vacante coincide">
          Prueba con otro título, empresa o estado.
        </EmptyState>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((row) => (
            <VacancyCard key={row.vacancy.id} row={row} />
          ))}
        </ul>
      )}
    </>
  );
}

function VacancyCard({ row: { vacancy, cvCount } }: { row: VacancyRow }) {
  return (
    <li>
      <Link
        href={`/vacancies/${encodeURIComponent(vacancy.id)}`}
        className="flex h-full flex-col gap-3 rounded-xl border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-medium leading-snug">{vacancy.title}</p>
            <p className="flex items-center gap-1 text-sm text-muted-foreground">
              <Briefcase className="size-3.5 shrink-0" /> {vacancy.company}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {vacancy.archivedAt && <Badge variant="secondary">Archivada</Badge>}
            <VacancyStatusBadge status={vacancy.status} discardReason={vacancy.discardReason} />
          </div>
        </div>
        <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {vacancy.location && <span>{vacancy.location}</span>}
          <span>{vacancy.platform}</span>
          <span className="inline-flex items-center gap-1">
            <FileText className="size-3" />
            {cvCount === 1 ? "1 CV" : `${cvCount} CVs`}
          </span>
          <time dateTime={vacancy.createdAt} className="ml-auto">
            {new Date(vacancy.createdAt).toLocaleDateString()}
          </time>
        </div>
      </Link>
    </li>
  );
}
