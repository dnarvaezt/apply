"use client";

import type { Company } from "@apply/shared";
import { AlertCircle, ExternalLink, Loader2, RotateCcw } from "lucide-react";
import { type FormEvent, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/reui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, api } from "@/lib/api";
import { type CompanyFormValues, EMPTY_COMPANY_FORM, toCreateCompanyPayload } from "./company-form";

interface ConflictState {
  message: string;
  existingId: string;
  archived: boolean;
}

export interface CreateCompanyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (company: Company) => void;
  onOpenExisting: (id: string) => void;
  onRestored: (company: Company) => void;
}

/** Diálogo de creación de empresa con resolución guiada de conflicto `409` (#110 REQ-006). */
export function CreateCompanyDialog({
  open,
  onOpenChange,
  onCreated,
  onOpenExisting,
  onRestored,
}: CreateCompanyDialogProps) {
  const [values, setValues] = useState<CompanyFormValues>(EMPTY_COMPANY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ConflictState | null>(null);

  const nameId = useId();
  const sectorId = useId();
  const locationId = useId();
  const websiteId = useId();
  const notesId = useId();

  useEffect(() => {
    if (open) {
      setValues(EMPTY_COMPANY_FORM);
      setError(null);
      setConflict(null);
      setSubmitting(false);
      setRestoring(false);
    }
  }, [open]);

  function handleOpenChange(next: boolean) {
    if (submitting || restoring) return;
    onOpenChange(next);
  }

  function updateField<K extends keyof CompanyFormValues>(field: K, value: string) {
    setValues((prev) => ({ ...prev, [field]: value }));
    setError(null);
    setConflict(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || restoring) return;
    const payload = toCreateCompanyPayload(values);
    if (!payload.name) {
      setError("El nombre de la empresa es obligatorio.");
      return;
    }

    setSubmitting(true);
    setError(null);
    setConflict(null);
    try {
      const created = await api.companies.create(payload);
      toast.success(`Empresa "${created.name}" creada`);
      onOpenChange(false);
      onCreated(created);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.existingId) {
        setConflict({
          message: err.message,
          existingId: err.existingId,
          archived: Boolean(err.archived),
        });
      } else {
        setError(err instanceof Error ? err.message : "No se pudo crear la empresa.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRestoreExisting() {
    if (!conflict || restoring) return;
    setRestoring(true);
    setError(null);
    try {
      const restored = await api.companies.unarchive(conflict.existingId);
      toast.success(`Empresa "${restored.name}" restaurada`);
      onOpenChange(false);
      onRestored(restored);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo restaurar la empresa.");
    } finally {
      setRestoring(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent data-id="create-company-dialog">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => void handleSubmit(e)}
          noValidate
          data-id="create-company-dialog__form"
        >
          <DialogHeader>
            <DialogTitle>Nueva empresa</DialogTitle>
            <DialogDescription>
              Registra una empresa en el perfil activo para vincular vacantes y contactos.
            </DialogDescription>
          </DialogHeader>

          {error && (
            <Alert variant="destructive" data-id="create-company-dialog__error">
              <AlertCircle aria-hidden="true" />
              <AlertTitle>No se pudo guardar</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {conflict && (
            <Alert variant="destructive" data-id="create-company-dialog__conflict">
              <AlertCircle aria-hidden="true" />
              <AlertTitle>Empresa ya registrada</AlertTitle>
              <AlertDescription className="flex flex-col gap-3">
                <span>{conflict.message}</span>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      onOpenChange(false);
                      onOpenExisting(conflict.existingId);
                    }}
                  >
                    <ExternalLink aria-hidden="true" /> Abrir empresa
                  </Button>
                  {conflict.archived && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={restoring}
                      onClick={() => void handleRestoreExisting()}
                    >
                      {restoring ? (
                        <Loader2 className="animate-spin" aria-hidden="true" />
                      ) : (
                        <RotateCcw aria-hidden="true" />
                      )}{" "}
                      Restaurar empresa
                    </Button>
                  )}
                </div>
              </AlertDescription>
            </Alert>
          )}

          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={nameId}>Nombre *</Label>
              <Input
                id={nameId}
                value={values.name}
                onChange={(e) => updateField("name", e.target.value)}
                placeholder="Ej. ACME S.A."
                required
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={sectorId}>Sector</Label>
                <Input
                  id={sectorId}
                  value={values.sector}
                  onChange={(e) => updateField("sector", e.target.value)}
                  placeholder="Ej. Fintech"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={locationId}>Ubicación</Label>
                <Input
                  id={locationId}
                  value={values.location}
                  onChange={(e) => updateField("location", e.target.value)}
                  placeholder="Ej. Bogotá / Remoto"
                />
              </div>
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
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={notesId}>Notas</Label>
              <Textarea
                id={notesId}
                rows={3}
                value={values.notes}
                onChange={(e) => updateField("notes", e.target.value)}
                placeholder="Cultura, rango salarial, referencias…"
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={submitting || restoring}
              onClick={() => onOpenChange(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={submitting || restoring}>
              {submitting && <Loader2 className="animate-spin" aria-hidden="true" />} Crear empresa
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
