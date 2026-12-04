"use client";

import type { CompanyDetail } from "@apply/shared";
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  Briefcase,
  ExternalLink,
  Loader2,
  Mail,
  Phone,
  RotateCcw,
  Save,
  Users,
} from "lucide-react";
import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { LoadFailure, LoadingBlock } from "@/components/load-state";
import { Alert, AlertDescription, AlertTitle } from "@/components/reui/alert";
import { Badge } from "@/components/reui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { VacancyStatusBadge } from "@/features/process/vacancy-status-badge";
import { ApiError, api } from "@/lib/api";
import { useLoad } from "@/lib/use-load";
import {
  type CompanyFormValues,
  companyToFormValues,
  EMPTY_COMPANY_FORM,
  toUpdateCompanyPayload,
} from "./company-form";

/** Detalle de empresa: edición, archivado/restauración con confirmación, vacantes y contactos (#110 REQ-006). */
export function CompanyDetailPage({ id }: { id: string }) {
  const fetcher = useCallback(() => api.companies.get(id), [id]);
  const { load, reload, update } = useLoad(fetcher);
  const [values, setValues] = useState<CompanyFormValues>(EMPTY_COMPANY_FORM);
  const [saving, setSaving] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [conflictId, setConflictId] = useState<string | null>(null);

  const nameId = useId();
  const sectorId = useId();
  const locationId = useId();
  const websiteId = useId();
  const notesId = useId();

  useEffect(() => {
    if (load.state === "ready") {
      setValues(companyToFormValues(load.data));
      setFormError(null);
      setConflictId(null);
    }
  }, [load]);

  if (load.state === "loading") {
    return (
      <div className="flex flex-col gap-4" data-id="company-detail__loading">
        <LoadingBlock label="Cargando empresa…" className="h-24" />
        <LoadingBlock className="h-64" />
      </div>
    );
  }

  if (load.state === "error") {
    return (
      <div className="flex flex-col gap-4" data-id="company-detail__error">
        <BackLink />
        <LoadFailure
          title="No se pudo cargar la empresa"
          message={load.message}
          onRetry={() => void reload()}
        />
      </div>
    );
  }

  const company = load.data;
  const isArchived = company.archivedAt !== null;

  function updateField<K extends keyof CompanyFormValues>(field: K, value: string) {
    setValues((prev) => ({ ...prev, [field]: value }));
    setFormError(null);
    setConflictId(null);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const payload = toUpdateCompanyPayload(values);
    if (!payload.name) {
      setFormError("El nombre de la empresa es obligatorio.");
      return;
    }

    setSaving(true);
    setFormError(null);
    setConflictId(null);
    try {
      const saved = await api.companies.update(company.id, payload);
      update((prev) => ({ ...prev, ...saved }));
      toast.success("Cambios guardados");
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.existingId) {
        setFormError(err.message);
        setConflictId(err.existingId);
      } else {
        setFormError(err instanceof Error ? err.message : "No se pudieron guardar los cambios.");
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleArchive() {
    if (archiving) return;
    setArchiving(true);
    try {
      const updated = isArchived
        ? await api.companies.unarchive(company.id)
        : await api.companies.archive(company.id);
      update((prev) => ({ ...prev, ...updated }));
      toast.success(isArchived ? "Empresa restaurada" : "Empresa archivada");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo actualizar el estado.");
    } finally {
      setArchiving(false);
    }
  }

  return (
    <div className="flex flex-col gap-6" data-id="company-detail">
      <header className="flex flex-col gap-3" data-id="company-detail__header">
        <BackLink />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="text-2xl font-semibold tracking-tight break-words">{company.name}</h2>
            {isArchived && <Badge variant="secondary">Archivada</Badge>}
          </div>
          <ConfirmDialog
            trigger={
              <Button variant="outline" disabled={archiving} data-id="company-detail__archive-btn">
                {isArchived ? <RotateCcw aria-hidden="true" /> : <Archive aria-hidden="true" />}
                {isArchived ? "Restaurar" : "Archivar"}
              </Button>
            }
            title={
              isArchived
                ? `¿Restaurar la empresa "${company.name}"?`
                : `¿Archivar la empresa "${company.name}"?`
            }
            description={
              isArchived
                ? "Volverá a aparecer en el listado de empresas activas."
                : "Dejará de mostrarse en el listado activo, pero sus vacantes y contactos históricos se conservarán."
            }
            confirmLabel={isArchived ? "Restaurar empresa" : "Archivar empresa"}
            onConfirm={() => void handleToggleArchive()}
          />
        </div>
      </header>

      <Card data-id="company-detail__edit-card">
        <CardHeader>
          <CardTitle>Datos de la empresa</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => void handleSave(e)}
            noValidate
            data-id="company-detail__form"
          >
            {formError && (
              <Alert variant="destructive" data-id="company-detail__form-error">
                <AlertCircle aria-hidden="true" />
                <AlertTitle>No se pudo actualizar</AlertTitle>
                <AlertDescription className="flex flex-col gap-2">
                  <span>{formError}</span>
                  {conflictId && (
                    <Link
                      href={`/companies/${encodeURIComponent(conflictId)}`}
                      className="inline-flex items-center gap-1 underline underline-offset-2"
                    >
                      Abrir empresa existente{" "}
                      <ExternalLink className="size-3.5" aria-hidden="true" />
                    </Link>
                  )}
                </AlertDescription>
              </Alert>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={nameId}>Nombre *</Label>
                <Input
                  id={nameId}
                  value={values.name}
                  onChange={(e) => updateField("name", e.target.value)}
                  required
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={sectorId}>Sector</Label>
                <Input
                  id={sectorId}
                  value={values.sector}
                  onChange={(e) => updateField("sector", e.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={locationId}>Ubicación</Label>
                <Input
                  id={locationId}
                  value={values.location}
                  onChange={(e) => updateField("location", e.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={websiteId}>Sitio web</Label>
                <Input
                  id={websiteId}
                  type="url"
                  value={values.websiteUrl}
                  onChange={(e) => updateField("websiteUrl", e.target.value)}
                  placeholder="https://empresa.example"
                />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={notesId}>Notas</Label>
              <Textarea
                id={notesId}
                rows={3}
                value={values.notes}
                onChange={(e) => updateField("notes", e.target.value)}
              />
            </div>
            <div className="flex justify-end">
              <Button type="submit" disabled={saving}>
                {saving ? (
                  <Loader2 className="animate-spin" aria-hidden="true" />
                ) : (
                  <Save aria-hidden="true" />
                )}{" "}
                Guardar cambios
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <CompanyVacanciesSection vacancies={company.vacancies} />
      <CompanyContactsSection contacts={company.contacts} />
    </div>
  );
}

function CompanyVacanciesSection({ vacancies }: { vacancies: CompanyDetail["vacancies"] }) {
  return (
    <section className="flex flex-col gap-3" data-id="company-detail__vacancies">
      <div className="flex items-center gap-2">
        <Briefcase className="size-4 text-muted-foreground" aria-hidden="true" />
        <h3 className="text-lg font-semibold">Vacantes asociadas ({vacancies.length})</h3>
      </div>
      {vacancies.length === 0 ? (
        <EmptyState title="Sin vacantes asociadas">
          Las vacantes creadas para esta empresa aparecerán aquí.
        </EmptyState>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {vacancies.map((v) => (
            <li key={v.id}>
              <Link
                href={`/vacancies/${encodeURIComponent(v.id)}`}
                className="flex flex-col gap-2 rounded-xl border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="font-medium leading-snug">{v.title}</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {v.archivedAt && <Badge variant="secondary">Archivada</Badge>}
                    <VacancyStatusBadge status={v.status} discardReason={v.discardReason} />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {v.location && <span>{v.location}</span>}
                  <span>{v.platform}</span>
                  <time dateTime={v.createdAt} className="ml-auto">
                    {new Date(v.createdAt).toLocaleDateString()}
                  </time>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CompanyContactsSection({ contacts }: { contacts: CompanyDetail["contacts"] }) {
  return (
    <section className="flex flex-col gap-3" data-id="company-detail__contacts">
      <div className="flex items-center gap-2">
        <Users className="size-4 text-muted-foreground" aria-hidden="true" />
        <h3 className="text-lg font-semibold">Contactos asociados ({contacts.length})</h3>
      </div>
      {contacts.length === 0 ? (
        <EmptyState title="Sin contactos asociados">
          Los contactos registrados en las vacantes de esta empresa aparecerán aquí.
        </EmptyState>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {contacts.map((contact) => (
            <li key={contact.id} className="flex flex-col gap-1.5 rounded-xl border bg-card p-4">
              <div className="flex items-baseline justify-between gap-2">
                <p className="font-medium">{contact.name}</p>
                {contact.title && (
                  <span className="text-xs text-muted-foreground">{contact.title}</span>
                )}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                {contact.email && (
                  <a
                    href={`mailto:${contact.email}`}
                    className="inline-flex items-center gap-1 text-foreground underline underline-offset-2"
                  >
                    <Mail className="size-3.5" aria-hidden="true" /> {contact.email}
                  </a>
                )}
                {contact.phone && (
                  <span className="inline-flex items-center gap-1">
                    <Phone className="size-3.5" aria-hidden="true" /> {contact.phone}
                  </span>
                )}
                {contact.profileUrl && (
                  <a
                    href={contact.profileUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-foreground underline underline-offset-2"
                  >
                    Perfil <ExternalLink className="size-3.5" aria-hidden="true" />
                  </a>
                )}
              </div>
              {contact.notes && <p className="text-sm text-muted-foreground">{contact.notes}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function BackLink() {
  return (
    <Link
      href="/companies"
      className={buttonVariants({ variant: "ghost", size: "sm", className: "self-start" })}
    >
      <ArrowLeft aria-hidden="true" /> Empresas
    </Link>
  );
}
