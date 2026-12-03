"use client";

import type { ProfileSummary } from "@apply/shared";
import { Loader2 } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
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

export interface RenameProfileDialogProps {
  profile: ProfileSummary | null;
  onClose: () => void;
  onRename: (id: string, name: string) => Promise<void>;
}

/** Diálogo para renombrar un perfil existente con validación inline y protección contra doble envío. */
export function RenameProfileDialog({ profile, onClose, onRename }: RenameProfileDialogProps) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inputId = useId();
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (profile) {
      setName(profile.name);
      setError(null);
      setSubmitting(false);
    }
  }, [profile]);

  function handleOpenChange(open: boolean) {
    if (submitting) return;
    if (!open) onClose();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile || submitting) return;

    const trimmed = name.trim();
    if (!trimmed) {
      setError("El nombre del perfil es obligatorio.");
      inputRef.current?.focus();
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onRename(profile.id, trimmed);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo renombrar el perfil.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={profile !== null} onOpenChange={handleOpenChange}>
      <DialogContent data-id="rename-profile-dialog">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => void handleSubmit(event)}
          noValidate
          data-id="rename-profile-dialog__form"
        >
          <DialogHeader>
            <DialogTitle>Renombrar perfil</DialogTitle>
            <DialogDescription>
              Actualiza el nombre visible del perfil sin alterar sus vacantes, CVs ni archivos.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5" data-id="rename-profile-dialog__field">
            <Label htmlFor={inputId}>Nombre del perfil</Label>
            <Input
              ref={inputRef}
              id={inputId}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (error) setError(null);
              }}
              disabled={submitting}
              aria-invalid={error !== null ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              autoFocus
            />
            {error && (
              <p
                id={errorId}
                role="alert"
                className="text-sm text-destructive"
                data-id="rename-profile-dialog__error"
              >
                {error}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
              Cancelar
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting && <Loader2 className="animate-spin" aria-hidden="true" />}
              {submitting ? "Guardando…" : "Guardar"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
