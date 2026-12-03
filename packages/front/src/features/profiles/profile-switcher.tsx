"use client";

import { Loader2, Plus, Settings2 } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useProfile } from "./profile-provider";

/** Selector de perfil activo y diálogo de creación en `app-shell__topbar`. */
export function ProfileSwitcher() {
  const { profiles, activeProfileId, selectProfile, createProfile } = useProfile();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const selectId = useId();
  const inputId = useId();
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  function handleOpenChange(next: boolean) {
    if (submitting) return;
    setOpen(next);
    if (!next) {
      setName("");
      setError(null);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const trimmed = name.trim();
    if (!trimmed) {
      setError("El nombre del perfil es obligatorio.");
      inputRef.current?.focus();
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await createProfile(trimmed);
      setOpen(false);
      setName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear el perfil.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="ml-auto flex min-w-0 shrink-0 items-center gap-1.5" data-id="profile-switcher">
      <Label htmlFor={selectId} className="sr-only">
        Perfil activo
      </Label>
      <NativeSelect
        id={selectId}
        value={activeProfileId}
        onChange={(event) => selectProfile(event.target.value)}
        className="max-w-[128px] sm:max-w-[220px]"
        data-id="profile-switcher__select"
      >
        {profiles.map((profile) => (
          <NativeSelectOption key={profile.id} value={profile.id}>
            {profile.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>

      <Button
        variant="ghost"
        size="icon"
        nativeButton={false}
        aria-label="Administrar perfiles"
        title="Administrar perfiles"
        data-id="profile-switcher__manage"
        render={<Link href="/profiles" />}
      >
        <Settings2 aria-hidden="true" />
      </Button>

      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogTrigger
          render={
            <Button
              type="button"
              variant="outline"
              size="default"
              aria-label="Nuevo perfil"
              data-id="profile-switcher__new"
            >
              <Plus aria-hidden="true" />
              <span className="hidden sm:inline">Nuevo perfil</span>
            </Button>
          }
        />
        <DialogContent data-id="profile-switcher__dialog">
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => void handleSubmit(event)}
            noValidate
            data-id="profile-switcher__form"
          >
            <DialogHeader>
              <DialogTitle>Nuevo perfil</DialogTitle>
              <DialogDescription>
                Crea un perfil independiente para separar tus archivos, vacantes, CVs y métricas.
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-1.5" data-id="profile-switcher__field">
              <Label htmlFor={inputId}>Nombre del perfil</Label>
              <Input
                ref={inputRef}
                id={inputId}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  if (error) setError(null);
                }}
                placeholder="Ej. Backend Senior"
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
                  data-id="profile-switcher__error"
                >
                  {error}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => handleOpenChange(false)}
                disabled={submitting}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting && <Loader2 className="animate-spin" aria-hidden="true" />}
                {submitting ? "Creando…" : "Crear perfil"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
