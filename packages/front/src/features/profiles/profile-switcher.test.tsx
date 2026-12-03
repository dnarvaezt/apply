// @vitest-environment happy-dom
import type { Profile } from "@apply/shared";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "@/components/app-shell";
import { getActiveProfileId, setActiveProfileId } from "@/lib/api/http";
import { PROFILE_COOKIE_NAME, readProfileCookie } from "./profile-cookie";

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
    name: "Frontend",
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
});

afterEach(() => {
  cleanup();
  setActiveProfileId(null);
  clearProfileCookie();
  vi.unstubAllGlobals();
});

function StatefulChild() {
  const [count, setCount] = useState(0);
  return (
    <button type="button" onClick={() => setCount((c) => c + 1)}>
      Contador hijo: {count}
    </button>
  );
}

describe("ProfileSwitcher en AppShell (AC-003 y AC-004)", () => {
  it("aparece en app-shell__topbar con data-id en kebab-case, cambia de perfil y remonta <main>", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonReply(PROFILES)),
    );

    render(
      <AppShell>
        <StatefulChild />
      </AppShell>,
    );

    const select = (await screen.findByLabelText("Perfil activo")) as HTMLSelectElement;
    expect(select.getAttribute("data-id")).toBe("profile-switcher__select");
    expect(select.closest('[data-id="app-shell__topbar"]')).not.toBeNull();
    expect(select.closest('[data-id="profile-switcher"]')).not.toBeNull();
    expect(select.value).toBe("1");

    fireEvent.click(screen.getByRole("button", { name: "Contador hijo: 0" }));
    expect(screen.getByRole("button", { name: "Contador hijo: 1" })).toBeTruthy();

    fireEvent.change(select, { target: { value: "2" } });

    await waitFor(() => expect(select.value).toBe("2"));
    expect(readProfileCookie()).toBe("2");
    expect(getActiveProfileId()).toBe("2");
    expect(replaceMock).not.toHaveBeenCalled();
    // Al cambiar de perfil, <main> se remonta y el estado interno se reinicia
    expect(screen.getByRole("button", { name: "Contador hijo: 0" })).toBeTruthy();
  });

  it("valida nombre vacío y crea un nuevo perfil deshabilitando doble envío", async () => {
    let resolveCreate!: (res: Response) => void;
    const createPending = new Promise<Response>((resolve) => {
      resolveCreate = resolve;
    });
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/profiles" && init?.method === "POST") {
        return createPending;
      }
      return Promise.resolve(jsonReply(PROFILES));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <AppShell>
        <div>Contenido</div>
      </AppShell>,
    );

    await screen.findByLabelText("Perfil activo");
    const trigger = screen.getByRole("button", { name: "Nuevo perfil" });
    expect(trigger.getAttribute("data-id")).toBe("profile-switcher__new");

    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.getAttribute("data-id")).toBe("profile-switcher__dialog");
    const form = dialog.querySelector('[data-id="profile-switcher__form"]') as HTMLFormElement;
    expect(form).not.toBeNull();

    // Validación de nombre vacío
    const submitBtn = screen.getByRole("button", { name: "Crear perfil" }) as HTMLButtonElement;
    fireEvent.click(submitBtn);
    const alert = await screen.findByRole("alert");
    expect(alert.getAttribute("data-id")).toBe("profile-switcher__error");
    const input = screen.getByLabelText("Nombre del perfil");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(fetchMock).toHaveBeenCalledTimes(1); // solo el GET inicial

    // Envío válido con protección contra doble submit
    fireEvent.change(input, { target: { value: "  Data Engineer  " } });
    fireEvent.click(submitBtn);
    expect(submitBtn.disabled).toBe(true);
    fireEvent.submit(form);
    expect(fetchMock).toHaveBeenCalledTimes(2); // 1 GET + 1 POST únicamente

    const created: Profile = {
      id: "3",
      name: "Data Engineer",
      isDefault: false,
      createdAt: "2026-12-02T00:00:00.000Z",
      updatedAt: "2026-12-02T00:00:00.000Z",
    };
    resolveCreate(jsonReply(created, 201));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const select = screen.getByLabelText("Perfil activo") as HTMLSelectElement;
    expect(select.value).toBe("3");
    expect(readProfileCookie()).toBe("3");
    expect(getActiveProfileId()).toBe("3");
  });

  it("muestra el error del servidor en el diálogo si falla POST /api/profiles", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/profiles" && init?.method === "POST") {
        return Promise.resolve(jsonReply({ error: "Ya existe un perfil con ese nombre" }, 409));
      }
      return Promise.resolve(jsonReply(PROFILES));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <AppShell>
        <div>Contenido</div>
      </AppShell>,
    );

    await screen.findByLabelText("Perfil activo");
    fireEvent.click(screen.getByRole("button", { name: "Nuevo perfil" }));
    fireEvent.change(await screen.findByLabelText("Nombre del perfil"), {
      target: { value: "Principal" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Crear perfil" }));

    const alert = await screen.findByRole("alert");
    expect(alert.getAttribute("data-id")).toBe("profile-switcher__error");
    expect(alert.textContent).toContain("Ya existe un perfil con ese nombre");
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("redirige rutas de detalle (/vacancies/:id, /vacancies/:id/edit, /profile/:file) y mantiene /vacancies/new", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonReply(PROFILES)),
    );

    const cases: Array<{ path: string; expectedRedirect: string | null }> = [
      { path: "/vacancies/42", expectedRedirect: "/vacancies" },
      { path: "/vacancies/42/edit", expectedRedirect: "/vacancies" },
      { path: "/vacancies/new", expectedRedirect: null },
      { path: "/profile/00-contacto.md", expectedRedirect: "/profile" },
      { path: "/profile", expectedRedirect: null },
      { path: "/metrics", expectedRedirect: null },
    ];

    for (const testCase of cases) {
      replaceMock.mockReset();
      clearProfileCookie();
      currentPathname = testCase.path;

      const { unmount } = render(
        <AppShell>
          <div>Vista</div>
        </AppShell>,
      );

      const select = (await screen.findByLabelText("Perfil activo")) as HTMLSelectElement;
      fireEvent.change(select, { target: { value: "2" } });

      if (testCase.expectedRedirect) {
        expect(replaceMock).toHaveBeenCalledWith(testCase.expectedRedirect);
      } else {
        expect(replaceMock).not.toHaveBeenCalled();
      }
      unmount();
    }
  });
});
