"use client";

import type { CompanyWithCounts, VacancyArchivedFilter } from "@apply/shared";
import { Briefcase, Building2, MapPin, Plus, Search, Users } from "lucide-react";
import Link from "next/link";
import { useCallback, useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { LoadFailure, LoadingBlock } from "@/components/load-state";
import { Badge } from "@/components/reui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelectOption } from "@/components/ui/native-select";
import { SelectField } from "@/features/applications/select-field";
import { api } from "@/lib/api";
import { useLoad } from "@/lib/use-load";
import { CreateCompanyDialog } from "./create-company-dialog";

const ARCHIVED_EMPTY_TITLE: Record<VacancyArchivedFilter, string> = {
  active: "Aún no hay empresas activas",
  archived: "No hay empresas archivadas",
  all: "Aún no hay empresas",
};

/** Listado de empresas del perfil activo con búsqueda, filtro de archivado y creación (#110 REQ-006). */
export function CompanyListPage({ onOpenCompany }: { onOpenCompany: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const [archived, setArchived] = useState<VacancyArchivedFilter>("active");
  const [createOpen, setCreateOpen] = useState(false);

  const fetcher = useCallback(
    () => api.companies.list({ archived, q: query.trim() || undefined }),
    [archived, query],
  );
  const { load, reload } = useLoad(fetcher);

  const hasFilters = query.trim() !== "";

  return (
    <div className="flex flex-col gap-6" data-id="company-list">
      <header
        className="flex flex-wrap items-end justify-between gap-3"
        data-id="company-list__header"
      >
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">Empresas</h2>
          <p className="text-sm text-muted-foreground">
            {load.state === "ready"
              ? `${load.data.length} ${load.data.length === 1 ? "empresa" : "empresas"}`
              : "Empresas del perfil activo, sus vacantes y contactos."}
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)} data-id="company-list__create">
          <Plus aria-hidden="true" /> Nueva empresa
        </Button>
      </header>

      <div className="flex flex-wrap items-end gap-3" data-id="company-list__filters">
        <div className="relative w-full max-w-sm">
          <Search
            className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            aria-label="Buscar empresas"
            placeholder="Buscar por nombre, sector o ubicación…"
            className="pl-8"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <SelectField
          id="company-archived-filter"
          label="Mostrar"
          value={archived}
          onChange={(next) => setArchived(next as VacancyArchivedFilter)}
        >
          <NativeSelectOption value="active">Activas</NativeSelectOption>
          <NativeSelectOption value="archived">Archivadas</NativeSelectOption>
          <NativeSelectOption value="all">Todas</NativeSelectOption>
        </SelectField>
      </div>

      {load.state === "loading" && <LoadingBlock label="Cargando empresas…" />}
      {load.state === "error" && (
        <LoadFailure
          title="No se pudieron cargar las empresas"
          message={load.message}
          onRetry={() => void reload()}
        />
      )}
      {load.state === "ready" &&
        (load.data.length === 0 ? (
          <EmptyState
            icon={Building2}
            title={hasFilters ? "Ninguna empresa coincide" : ARCHIVED_EMPTY_TITLE[archived]}
          >
            {hasFilters ? (
              "Prueba con otro nombre, sector, ubicación o filtro."
            ) : (
              <p>Crea una empresa o ingresa una vacante para registrarla automáticamente.</p>
            )}
          </EmptyState>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-id="company-list__grid">
            {load.data.map((company) => (
              <CompanyCard key={company.id} company={company} />
            ))}
          </ul>
        ))}

      <CreateCompanyDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(created) => {
          void reload();
          onOpenCompany(created.id);
        }}
        onOpenExisting={onOpenCompany}
        onRestored={(restored) => {
          void reload();
          onOpenCompany(restored.id);
        }}
      />
    </div>
  );
}

function CompanyCard({ company }: { company: CompanyWithCounts }) {
  return (
    <li data-id="company-card">
      <Link
        href={`/companies/${encodeURIComponent(company.id)}`}
        className="flex h-full flex-col gap-3 rounded-xl border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-medium leading-snug break-words">{company.name}</p>
            {company.sector && (
              <p className="truncate text-sm text-muted-foreground">{company.sector}</p>
            )}
          </div>
          {company.archivedAt && <Badge variant="secondary">Archivada</Badge>}
        </div>
        <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {company.location && (
            <span className="inline-flex items-center gap-1">
              <MapPin className="size-3 shrink-0" aria-hidden="true" /> {company.location}
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <Briefcase className="size-3 shrink-0" aria-hidden="true" />
            {company.vacanciesCount === 1 ? "1 vacante" : `${company.vacanciesCount} vacantes`}
          </span>
          <span className="inline-flex items-center gap-1">
            <Users className="size-3 shrink-0" aria-hidden="true" />
            {company.contactsCount === 1 ? "1 contacto" : `${company.contactsCount} contactos`}
          </span>
        </div>
      </Link>
    </li>
  );
}
