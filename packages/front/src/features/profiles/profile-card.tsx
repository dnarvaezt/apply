"use client";

import type { ProfileSummary } from "@apply/shared";
import { Check, Loader2, Pencil, Star, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Badge } from "@/components/reui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";

export interface ProfileCardProps {
  profile: ProfileSummary;
  isActive: boolean;
  canDelete: boolean;
  busy: boolean;
  onSelect: (id: string) => void;
  onRename: (profile: ProfileSummary) => void;
  onPromoteDefault: (id: string) => void;
  onDelete: (id: string) => void;
}

const STAT_ITEMS = [
  { key: "vacanciesCount", id: "vacancies", label: "Vacantes" },
  { key: "companiesCount", id: "companies", label: "Empresas" },
  { key: "contactsCount", id: "contacts", label: "Contactos" },
  { key: "cvsCount", id: "cvs", label: "CVs" },
  { key: "profileFilesCount", id: "files", label: "Archivos" },
] as const;

/** Tarjeta individual de un perfil con sus métricas cuantitativas y acciones de gestión. */
export function ProfileCard({
  profile,
  isActive,
  canDelete,
  busy,
  onSelect,
  onRename,
  onPromoteDefault,
  onDelete,
}: ProfileCardProps) {
  return (
    <Card data-id="profiles-page__card">
      <CardHeader data-id="profiles-page__card-header">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="truncate">{profile.name}</CardTitle>
          <div className="flex flex-wrap items-center gap-1.5" data-id="profiles-page__badges">
            {profile.isDefault && (
              <Badge variant="primary-light" data-id="profiles-page__default-badge">
                Predeterminado
              </Badge>
            )}
            {isActive && (
              <Badge variant="success-light" data-id="profiles-page__active-badge">
                Activo
              </Badge>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-3" data-id="profiles-page__card-body">
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5" data-id="profiles-page__counts">
          {STAT_ITEMS.map(({ key, id, label }) => (
            <div
              key={key}
              className="rounded-lg border bg-muted/30 px-2.5 py-2"
              data-id={`profiles-page__stat-${id}`}
            >
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="text-base font-semibold tabular-nums">{profile[key]}</dd>
            </div>
          ))}
        </dl>

        {!canDelete && (
          <p className="text-xs text-muted-foreground" data-id="profiles-page__last-profile-hint">
            No puedes eliminar el único perfil existente. Crea otro perfil antes de borrar este.
          </p>
        )}
      </CardContent>

      <CardFooter
        className="flex flex-wrap items-center gap-2 border-t bg-muted/20 px-(--card-spacing) py-3"
        data-id="profiles-page__card-actions"
      >
        {!isActive && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => onSelect(profile.id)}
            data-id="profiles-page__select"
          >
            <Check aria-hidden="true" />
            Usar
          </Button>
        )}

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => onRename(profile)}
          data-id="profiles-page__rename"
        >
          <Pencil aria-hidden="true" />
          Renombrar
        </Button>

        {!profile.isDefault && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => onPromoteDefault(profile.id)}
            data-id="profiles-page__promote"
          >
            {busy ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Star aria-hidden="true" />
            )}
            Marcar como predeterminado
          </Button>
        )}

        {canDelete ? (
          <ConfirmDialog
            trigger={
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={busy}
                className="ml-auto"
                data-id="profiles-page__delete"
              >
                <Trash2 aria-hidden="true" />
                Eliminar
              </Button>
            }
            title={`¿Eliminar «${profile.name}»?`}
            description={
              <>
                Se eliminarán permanentemente <strong>{profile.vacanciesCount}</strong> vacantes,{" "}
                <strong>{profile.companiesCount}</strong> empresas,{" "}
                <strong>{profile.contactsCount}</strong> contactos,{" "}
                <strong>{profile.cvsCount}</strong> CVs y{" "}
                <strong>{profile.profileFilesCount}</strong> archivos del perfil. Esta acción no se
                puede deshacer.
              </>
            }
            confirmLabel="Eliminar perfil"
            onConfirm={() => onDelete(profile.id)}
          />
        ) : (
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled
            className="ml-auto"
            data-id="profiles-page__delete"
          >
            <Trash2 aria-hidden="true" />
            Eliminar
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}
