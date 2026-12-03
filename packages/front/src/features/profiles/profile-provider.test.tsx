// @vitest-environment happy-dom
import type { Profile } from "@apply/shared";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getActiveProfileId, setActiveProfileId } from "@/lib/api/http";
import { PROFILE_COOKIE_NAME, readProfileCookie } from "./profile-cookie";
import { ProfileProvider, useProfile } from "./profile-provider";

const replaceMock = vi.fn();
let currentPathname = "/vacancies";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: replaceMock, push: vi.fn() }),
  usePathname: () => currentPathname,
}));

const PROFILES: Profile[] = [
  {
    id: "1",
    name: "Principal",
    isDefault: true,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  },
  {
    id: "2",
    name: "Backend",
    isDefault: false,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  },
];

const jsonReply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function clearProfileCookie() {
  // biome-ignore lint/suspicious/noDocumentCookie: limpieza controlada de cookie en entorno de prueba happy-dom
  document.cookie = `${PROFILE_COOKIE_NAME}=; path=/; Max-Age=0`;
}

beforeEach(() => {
  currentPathname = "/vacancies";
  replaceMock.mockReset();
  setActiveProfileId(null);
  clearProfileCookie();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  setActiveProfileId(null);
  clearProfileCookie();
  vi.unstubAllGlobals();
});

function ChildProbe({
  onMount,
}: {
  onMount?: (activeId: string, headerId: string | null) => void;
}) {
  const { activeProfile, activeProfileId } = useProfile();
  useEffect(() => {
    onMount?.(activeProfileId, getActiveProfileId());
  }, [activeProfileId, onMount]);
  return <div data-id="probe">Activo: {activeProfile.name}</div>;
}

function FetchingChild() {
  const { activeProfile } = useProfile();
  useEffect(() => {
    void fetch("/api/vacancies", {
      headers: { "X-Profile-Id": getActiveProfileId() ?? "" },
    });
  }, []);
  return <div>Hijo {activeProfile.id}</div>;
}

describe("ProfileProvider (AC-001)", () => {
  it("espera a GET /api/profiles mostrando LoadingBlock antes de montar hijos y fija la cookie al default", async () => {
    let resolveProfiles!: (res: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      resolveProfiles = resolve;
    });
    const fetchMock = vi.fn(() => pending);
    vi.stubGlobal("fetch", fetchMock);
    const onMount = vi.fn();

    render(
      <ProfileProvider>
        <ChildProbe onMount={onMount} />
      </ProfileProvider>,
    );

    expect(screen.getByRole("status").textContent).toContain("Cargando perfiles");
    expect(screen.queryByText(/Activo:/)).toBeNull();
    expect(onMount).not.toHaveBeenCalled();

    resolveProfiles(jsonReply(PROFILES));

    await waitFor(() => expect(screen.getByText("Activo: Principal")).toBeTruthy());
    expect(onMount).toHaveBeenCalledWith("1", "1");
    expect(readProfileCookie()).toBe("1");
    expect(localStorage.length).toBe(0);
    expect(window.location.search).toBe("");
  });

  it("corrige una cookie obsoleta (99999) al perfil default antes de montar hijos y no dispara peticiones con 99999", async () => {
    // biome-ignore lint/suspicious/noDocumentCookie: fixture de cookie obsoleta para validar AC-001
    document.cookie = `${PROFILE_COOKIE_NAME}=99999; path=/`;

    const seenHeaders: Array<string | null> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      if (url === "/api/profiles") return jsonReply(PROFILES);
      seenHeaders.push(headers.get("X-Profile-Id"));
      return jsonReply([]);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ProfileProvider>
        <FetchingChild />
      </ProfileProvider>,
    );

    await waitFor(() => expect(screen.getByText("Hijo 1")).toBeTruthy());
    expect(readProfileCookie()).toBe("1");
    expect(getActiveProfileId()).toBe("1");
    expect(seenHeaders).toEqual(["1"]);
    expect(seenHeaders).not.toContain("99999");
    expect(localStorage.length).toBe(0);
  });

  it("conserva el perfil de la cookie si existe en GET /api/profiles", async () => {
    // biome-ignore lint/suspicious/noDocumentCookie: fixture de cookie válida
    document.cookie = `${PROFILE_COOKIE_NAME}=2; path=/`;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonReply(PROFILES)),
    );

    render(
      <ProfileProvider>
        <ChildProbe />
      </ProfileProvider>,
    );

    await waitFor(() => expect(screen.getByText("Activo: Backend")).toBeTruthy());
    expect(readProfileCookie()).toBe("2");
    expect(getActiveProfileId()).toBe("2");
  });

  it("muestra LoadFailure si falla GET /api/profiles y permite reintentar", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonReply({ error: "Base caída" }, 503))
      .mockResolvedValueOnce(jsonReply(PROFILES));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ProfileProvider>
        <ChildProbe />
      </ProfileProvider>,
    );

    await waitFor(() => expect(screen.getByText("Base caída")).toBeTruthy());
    expect(screen.queryByText(/Activo:/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Reintentar/ }));
    await waitFor(() => expect(screen.getByText("Activo: Principal")).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
