import type { CvMeta, MatchReport } from "@apply/shared";
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  BarChart3,
  Briefcase,
  ExternalLink,
  FileText,
  History,
  type LucideIcon,
  Pencil,
  RotateCcw,
  Trash2,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { LoadFailure, LoadingBlock } from "@/components/load-state";
import { Alert, AlertDescription, AlertTitle } from "@/components/reui/alert";
import { Badge } from "@/components/reui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CvSection } from "@/features/cvs/cv-section";
import { ContactsTab } from "@/features/process/contacts-tab";
import { HistoryPanel } from "@/features/process/history-panel";
import { VacancyStatusBadge } from "@/features/process/vacancy-status-badge";
import { ApiError, api } from "@/lib/api";
import { useLoad } from "@/lib/use-load";
import { MatchOverview } from "./match-overview";
import { VacancyMeta } from "./vacancy-meta";
import { VacancyOverview } from "./vacancy-overview";

export const DETAIL_TABS = ["vacancy", "cv", "match", "history", "contacts"] as const;
export type DetailTab = (typeof DETAIL_TABS)[number];

const TAB_LABEL: Record<DetailTab, string> = {
  vacancy: "Vacante",
  cv: "CV",
  match: "Match",
  history: "Historial",
  contacts: "Contactos",
};

const TAB_ICON: Record<DetailTab, LucideIcon> = {
  vacancy: Briefcase,
  cv: FileText,
  match: BarChart3,
  history: History,
  contacts: Users,
};

/** Tab de la URL (`?tab=`); uno desconocido o ausente abre la vacante. */
export function parseDetailTab(value: string | null): DetailTab {
  // `application` y `process` fueron tabs anteriores del proceso: los enlaces guardados abren el historial.
  if (value === "application" || value === "process") return "history";
  return DETAIL_TABS.find((t) => t === value) ?? "vacancy";
}

const newestFirst = (a: CvMeta, b: CvMeta) => b.createdAt.localeCompare(a.createdAt);

async function fetchDetail(id: string) {
  const [vacancy, cvs] = await Promise.all([api.vacancies.get(id), api.cvs.list()]);
  return { vacancy, cvs: cvs.filter((c) => c.vacancyId === id).sort(newestFirst) };
}

/** Detalle de la vacante en tabs: la vacante, su CV, el match y su proceso. */
export function VacancyDetailPage({
  id,
  tab,
  onSelectTab,
  onDeleted,
}: {
  id: string;
  tab: DetailTab;
  onSelectTab: (tab: DetailTab) => void;
  onDeleted: () => void;
}) {
  const fetcher = useCallback(() => fetchDetail(id), [id]);
  const { load, reload, update } = useLoad(fetcher);
  const [match, setMatch] = useState<MatchReport | null>(null);
  const [matching, setMatching] = useState(true);
  const [archiving, setArchiving] = useState(false);
  const [unarchiveConflict, setUnarchiveConflict] = useState<{
    message: string;
    existingVacancyId: string;
  } | null>(null);

  useEffect(() => {
    setMatch(null);
    setMatching(true);
    setUnarchiveConflict(null);
    api.vacancies
      .match(id)
      .then(setMatch)
      .catch((e: Error) => toast.error(`Análisis de match: ${e.message}`))
      .finally(() => setMatching(false));
  }, [id]);

  if (load.state === "loading") {
    return (
      <div className="flex flex-col gap-4">
        <LoadingBlock label="Cargando la vacante…" className="h-24" />
        <LoadingBlock className="h-96" />
      </div>
    );
  }
  if (load.state === "error") {
    return (
      <div className="flex flex-col gap-4">
        <BackLink />
        <LoadFailure
          title="No se pudo cargar la vacante"
          message={load.message}
          onRetry={() => void reload()}
        />
      </div>
    );
  }

  const { vacancy, cvs } = load.data;
  // Una vacante tiene un único CV (#76).
  const cv = cvs[0] ?? null;

  async function remove() {
    try {
      await api.vacancies.remove(vacancy.id);
      toast.success("Vacante eliminada");
      onDeleted();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function archive() {
    if (archiving) return;
    setArchiving(true);
    setUnarchiveConflict(null);
    try {
      const updated = await api.vacancies.archive(vacancy.id);
      update((d) => ({ ...d, vacancy: updated }));
      toast.success("Vacante archivada");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setArchiving(false);
    }
  }

  async function unarchive() {
    if (archiving) return;
    setArchiving(true);
    setUnarchiveConflict(null);
    try {
      const updated = await api.vacancies.unarchive(vacancy.id);
      update((d) => ({ ...d, vacancy: updated }));
      toast.success("Vacante restaurada");
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.existingVacancyId) {
        setUnarchiveConflict({
          message: e.message,
          existingVacancyId: e.existingVacancyId,
        });
      } else {
        toast.error((e as Error).message);
      }
    } finally {
      setArchiving(false);
    }
  }

  const isArchived = vacancy.archivedAt !== null;

  const setCvs = (change: (cvs: CvMeta[]) => CvMeta[]) =>
    update((d) => ({ ...d, cvs: change(d.cvs) }));

  return (
    <div className="flex flex-col gap-6" data-id="vacancy-detail">
      <header className="flex flex-col gap-3" data-id="vacancy-detail__header">
        <BackLink />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2" data-id="vacancy-detail__title">
              <h2 className="text-2xl font-semibold tracking-tight">{vacancy.title}</h2>
              {isArchived && <Badge variant="secondary">Archivada</Badge>}
              <VacancyStatusBadge status={vacancy.status} discardReason={vacancy.discardReason} />
            </div>
            <VacancyMeta vacancy={vacancy} />
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              href={`/vacancies/${encodeURIComponent(vacancy.id)}/edit`}
              className={buttonVariants({ variant: "outline" })}
            >
              <Pencil /> Editar
            </Link>
            {isArchived ? (
              <Button
                variant="outline"
                disabled={archiving}
                onClick={() => void unarchive()}
                data-id="vacancy-detail__unarchive"
              >
                <RotateCcw aria-hidden="true" /> Restaurar
              </Button>
            ) : (
              <ConfirmDialog
                trigger={
                  <Button variant="outline" disabled={archiving} data-id="vacancy-detail__archive">
                    <Archive aria-hidden="true" /> Archivar
                  </Button>
                }
                title={`¿Archivar la vacante "${vacancy.title}"?`}
                description="Dejará de aparecer en el listado activo, pero sus postulaciones, historial y métricas se conservarán."
                confirmLabel="Archivar vacante"
                onConfirm={() => void archive()}
              />
            )}
            <ConfirmDialog
              trigger={
                <Button variant="ghost">
                  <Trash2 /> Eliminar
                </Button>
              }
              title={`¿Eliminar la vacante "${vacancy.title}"?`}
              description="Se borran la vacante y su análisis de match; su CV se conserva sin vacante. No se puede deshacer."
              confirmLabel="Eliminar vacante"
              onConfirm={() => void remove()}
            />
          </div>
        </div>
        {unarchiveConflict && (
          <Alert variant="destructive" data-id="vacancy-detail__unarchive-conflict">
            <AlertCircle aria-hidden="true" />
            <AlertTitle>No se pudo restaurar la vacante</AlertTitle>
            <AlertDescription className="flex flex-col gap-2">
              <span>{unarchiveConflict.message}</span>
              <Link
                href={`/vacancies/${encodeURIComponent(unarchiveConflict.existingVacancyId)}`}
                className="inline-flex items-center gap-1 underline underline-offset-2"
              >
                Abrir vacante activa <ExternalLink className="size-3.5" aria-hidden="true" />
              </Link>
            </AlertDescription>
          </Alert>
        )}
      </header>

      <Tabs value={tab} onValueChange={(next) => onSelectTab(parseDetailTab(String(next)))}>
        <TabsList
          aria-label="Secciones de la vacante"
          className="w-full group-data-horizontal/tabs:h-auto sm:w-fit"
          data-id="vacancy-detail__tabs"
        >
          {DETAIL_TABS.map((t) => {
            const Icon = TAB_ICON[t];
            return (
              <TabsTrigger
                key={t}
                value={t}
                className="min-h-11 flex-col gap-0.5 px-1 text-xs sm:min-h-7 sm:flex-row sm:gap-1.5 sm:px-3 sm:text-sm"
              >
                <Icon aria-hidden="true" />
                {TAB_LABEL[t]}
              </TabsTrigger>
            );
          })}
        </TabsList>
        <TabsContent value="vacancy">
          <VacancyOverview vacancy={vacancy} />
        </TabsContent>
        <TabsContent value="cv">
          <CvSection
            vacancyId={vacancy.id}
            cv={cv}
            onMatch={setMatch}
            onGenerated={(doc) => setCvs(() => [doc])}
            onSaved={(saved) => setCvs(() => [saved])}
            onDeleted={() => setCvs(() => [])}
          />
        </TabsContent>
        <TabsContent value="match">
          <MatchOverview vacancy={vacancy} match={match} matching={matching} />
        </TabsContent>
        <TabsContent value="history">
          <HistoryPanel
            vacancyId={vacancy.id}
            onMoved={(state) => update((d) => ({ ...d, vacancy: { ...d.vacancy, ...state } }))}
          />
        </TabsContent>
        <TabsContent value="contacts">
          <ContactsTab vacancyId={vacancy.id} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function BackLink() {
  return (
    <Link
      href="/vacancies"
      className={buttonVariants({ variant: "ghost", size: "sm", className: "self-start" })}
    >
      <ArrowLeft /> Vacantes
    </Link>
  );
}
