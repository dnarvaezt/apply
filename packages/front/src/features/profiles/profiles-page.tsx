"use client";

import type { ProfileSummary } from "@apply/shared";
import { AlertCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { LoadFailure, LoadingBlock } from "@/components/load-state";
import { Alert, AlertDescription, AlertTitle } from "@/components/reui/alert";
import { api } from "@/lib/api";
import { ProfileCard } from "./profile-card";
import { useProfile } from "./profile-provider";
import { RenameProfileDialog } from "./rename-profile-dialog";

type PageState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; summaries: ProfileSummary[] };

/** Vista `/profiles`: consulta resúmenes cuantitativos y gestiona renombrado, predeterminado y purga segura. */
export function ProfilesPage() {
  const { activeProfileId, selectProfile, updateProfile, deleteProfile } = useProfile();
  const [state, setState] = useState<PageState>({ status: "loading" });
  const [renaming, setRenaming] = useState<ProfileSummary | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadSummaries = useCallback(async (isCancelled?: () => boolean) => {
    try {
      const summaries = await api.profiles.summaries();
      if (isCancelled?.()) return;
      setState({ status: "ready", summaries });
    } catch (error: unknown) {
      if (isCancelled?.()) return;
      const message =
        error instanceof Error ? error.message : "No se pudieron cargar los resúmenes de perfiles.";
      setState({ status: "error", message });
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadSummaries(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [loadSummaries]);

  async function handleRename(id: string, name: string) {
    setActionError(null);
    await updateProfile(id, { name });
    await loadSummaries();
    toast.success("Perfil renombrado");
  }

  async function handlePromoteDefault(id: string) {
    setBusyId(id);
    setActionError(null);
    try {
      await updateProfile(id, { isDefault: true });
      await loadSummaries();
      toast.success("Perfil marcado como predeterminado");
    } catch (error: unknown) {
      setActionError(
        error instanceof Error ? error.message : "No se pudo actualizar el perfil predeterminado.",
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(id: string) {
    setBusyId(id);
    setActionError(null);
    try {
      await deleteProfile(id);
      await loadSummaries();
      toast.success("Perfil eliminado");
    } catch (error: unknown) {
      setActionError(error instanceof Error ? error.message : "No se pudo eliminar el perfil.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="flex flex-col gap-4" data-id="profiles-page">
      <header className="flex flex-col gap-1" data-id="profiles-page__header">
        <h1 className="text-xl font-semibold tracking-tight">Perfiles</h1>
        <p className="text-sm text-muted-foreground">
          Consulta el volumen de datos por perfil, renombra, elige el perfil predeterminado o
          elimina perfiles que ya no necesites.
        </p>
      </header>

      {actionError && (
        <Alert variant="destructive" data-id="profiles-page__action-error">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>No se pudo completar la acción</AlertTitle>
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      )}

      {state.status === "loading" && <LoadingBlock label="Cargando resúmenes de perfiles…" />}

      {state.status === "error" && (
        <LoadFailure
          title="No se pudieron cargar los perfiles"
          message={state.message}
          onRetry={() => {
            setState({ status: "loading" });
            void loadSummaries();
          }}
        />
      )}

      {state.status === "ready" && (
        <div className="grid gap-4 lg:grid-cols-2" data-id="profiles-page__list">
          {state.summaries.map((profile) => (
            <ProfileCard
              key={profile.id}
              profile={profile}
              isActive={profile.id === activeProfileId}
              canDelete={state.summaries.length > 1}
              busy={busyId === profile.id}
              onSelect={selectProfile}
              onRename={setRenaming}
              onPromoteDefault={(id) => void handlePromoteDefault(id)}
              onDelete={(id) => void handleDelete(id)}
            />
          ))}
        </div>
      )}

      <RenameProfileDialog
        profile={renaming}
        onClose={() => setRenaming(null)}
        onRename={handleRename}
      />
    </section>
  );
}
