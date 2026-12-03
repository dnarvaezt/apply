"use client";

import type { DeleteProfileResponse, Profile, UpdateProfileRequest } from "@apply/shared";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { LoadFailure, LoadingBlock } from "@/components/load-state";
import { api } from "@/lib/api";
import { setActiveProfileId } from "@/lib/api/http";
import {
  profileSwitchRedirect,
  readProfileCookie,
  resolveInitialProfile,
  writeProfileCookie,
} from "./profile-cookie";

export interface ProfileContextValue {
  profiles: Profile[];
  activeProfile: Profile;
  activeProfileId: string;
  selectProfile: (profileId: string) => void;
  createProfile: (name: string) => Promise<Profile>;
  updateProfile: (id: string, input: UpdateProfileRequest) => Promise<Profile>;
  deleteProfile: (id: string) => Promise<DeleteProfileResponse>;
}

const ProfileContext = createContext<ProfileContextValue | null>(null);

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; profiles: Profile[]; activeId: string };

function sortProfiles(list: Profile[]): Profile[] {
  return [...list].sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    const createdDiff = a.createdAt.localeCompare(b.createdAt);
    if (createdDiff !== 0) return createdDiff;
    return Number(a.id) - Number(b.id);
  });
}

/**
 * Inicializa y valida el perfil activo en `useEffect` contra `GET /api/profiles`, sincroniza la
 * cookie `apply_profile_id` y `X-Profile-Id` antes de montar `{children}`.
 */
export function ProfileProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const activeIdRef = useRef<string | null>(null);
  const pathname = usePathname();
  const router = useRouter();

  const loadProfiles = useCallback(async (isCancelled: () => boolean) => {
    setState({ status: "loading" });
    try {
      const profiles = await api.profiles.list();
      if (isCancelled()) return;
      const cookieId = readProfileCookie();
      const resolved = resolveInitialProfile(profiles, cookieId);
      if (!resolved) {
        setState({ status: "error", message: "No se encontró ningún perfil disponible." });
        return;
      }
      if (cookieId !== resolved.id) {
        writeProfileCookie(resolved.id);
      }
      setActiveProfileId(resolved.id);
      activeIdRef.current = resolved.id;
      setState({ status: "ready", profiles, activeId: resolved.id });
    } catch (error: unknown) {
      if (isCancelled()) return;
      const message =
        error instanceof Error ? error.message : "No se pudieron cargar los perfiles.";
      setState({ status: "error", message });
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadProfiles(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [loadProfiles]);

  const redirectAfterSwitch = useCallback(() => {
    const target = profileSwitchRedirect(pathname);
    if (target) {
      router.replace(target);
    }
  }, [pathname, router]);

  const selectProfile = useCallback(
    (profileId: string) => {
      if (state.status !== "ready" || state.activeId === profileId) return;
      if (!state.profiles.some((p) => p.id === profileId)) return;
      writeProfileCookie(profileId);
      setActiveProfileId(profileId);
      activeIdRef.current = profileId;
      setState((prev) => (prev.status === "ready" ? { ...prev, activeId: profileId } : prev));
      redirectAfterSwitch();
    },
    [state, redirectAfterSwitch],
  );

  const createProfile = useCallback(
    async (name: string): Promise<Profile> => {
      const created = await api.profiles.create({ name });
      writeProfileCookie(created.id);
      setActiveProfileId(created.id);
      activeIdRef.current = created.id;
      setState((prev) => {
        if (prev.status !== "ready") {
          return { status: "ready", profiles: [created], activeId: created.id };
        }
        return {
          status: "ready",
          profiles: [...prev.profiles, created],
          activeId: created.id,
        };
      });
      redirectAfterSwitch();
      return created;
    },
    [redirectAfterSwitch],
  );

  const updateProfile = useCallback(
    async (id: string, input: UpdateProfileRequest): Promise<Profile> => {
      const updated = await api.profiles.update(id, input);
      setState((prev) => {
        if (prev.status !== "ready") return prev;
        const nextProfiles = prev.profiles.map((profile) => {
          if (profile.id === updated.id) return updated;
          return updated.isDefault ? { ...profile, isDefault: false } : profile;
        });
        return {
          ...prev,
          profiles: sortProfiles(nextProfiles),
        };
      });
      return updated;
    },
    [],
  );

  const deleteProfile = useCallback(
    async (id: string): Promise<DeleteProfileResponse> => {
      const result = await api.profiles.remove(id);
      const deletingActive = activeIdRef.current === result.deletedId;

      if (deletingActive) {
        writeProfileCookie(result.fallbackProfileId);
        setActiveProfileId(result.fallbackProfileId);
        activeIdRef.current = result.fallbackProfileId;
      }

      setState((prev) => {
        if (prev.status !== "ready") return prev;
        const remaining = prev.profiles
          .filter((profile) => profile.id !== result.deletedId)
          .map((profile) => {
            if (result.promotedDefaultId === null) return profile;
            return { ...profile, isDefault: profile.id === result.promotedDefaultId };
          });
        const nextActiveId =
          prev.activeId === result.deletedId ? result.fallbackProfileId : prev.activeId;
        return {
          status: "ready",
          profiles: sortProfiles(remaining),
          activeId: nextActiveId,
        };
      });

      if (deletingActive) {
        redirectAfterSwitch();
      }

      return result;
    },
    [redirectAfterSwitch],
  );

  const value = useMemo<ProfileContextValue | null>(() => {
    if (state.status !== "ready") return null;
    const activeProfile = state.profiles.find((p) => p.id === state.activeId) ?? state.profiles[0];
    return {
      profiles: state.profiles,
      activeProfile,
      activeProfileId: activeProfile.id,
      selectProfile,
      createProfile,
      updateProfile,
      deleteProfile,
    };
  }, [state, selectProfile, createProfile, updateProfile, deleteProfile]);

  if (state.status === "loading") {
    return (
      <div className="mx-auto w-full max-w-[1600px] p-4" data-id="profile-provider__loading">
        <LoadingBlock label="Cargando perfiles…" />
      </div>
    );
  }

  if (state.status === "error" || value === null) {
    return (
      <div className="mx-auto w-full max-w-[1600px] p-4" data-id="profile-provider__error">
        <LoadFailure
          title="No se pudieron cargar los perfiles"
          message={
            state.status === "error" ? state.message : "Error inesperado al cargar perfiles."
          }
          onRetry={() => void loadProfiles(() => false)}
        />
      </div>
    );
  }

  return <ProfileContext.Provider value={value}>{children}</ProfileContext.Provider>;
}

/** Accede al perfil activo y las acciones de gestión dentro de `ProfileProvider`. */
export function useProfile(): ProfileContextValue {
  const ctx = useContext(ProfileContext);
  if (!ctx) {
    throw new Error("useProfile debe usarse dentro de ProfileProvider");
  }
  return ctx;
}
