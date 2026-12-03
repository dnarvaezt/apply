// @vitest-environment happy-dom
import type { Profile, ProfileSummary } from "@apply/shared";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getActiveProfileId, setActiveProfileId } from "@/lib/api/http";
import { PROFILE_COOKIE_NAME, readProfileCookie } from "./profile-cookie";
import { ProfileProvider } from "./profile-provider";
import { ProfilesPage } from "./profiles-page";

const replaceMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: replaceMock, push: vi.fn() }),
  usePathname: () => "/profiles",
}));

const BASE_PROFILES: Profile[] = [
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
    createdAt: "2026-12-02T00:00:00.000Z",
    updatedAt: "2026-12-02T00:00:00.000Z",
  },
];

const BASE_SUMMARIES: ProfileSummary[] = [
  {
    ...BASE_PROFILES[0],
    vacanciesCount: 4,
    cvsCount: 2,
    contactsCount: 3,
    companiesCount: 2,
    profileFilesCount: 5,
  },
  {
    ...BASE_PROFILES[1],
    vacanciesCount: 1,
    cvsCount: 1,
    contactsCount: 0,
    companiesCount: 1,
    profileFilesCount: 4,
  },
];

const jsonReply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function clearProfileCookie() {
  // biome-ignore lint/suspicious/noDocumentCookie: limpieza de cookie en entorno happy-dom
  document.cookie = `${PROFILE_COOKIE_NAME}=; path=/; Max-Age=0`;
}

beforeEach(() => {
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

describe("ProfilesPage (AC-008)", () => {
  it("muestra resúmenes cuantitativos, renombra, promueve a predeterminado y elimina el perfil activo con ConfirmDialog", async () => {
    let summaries = BASE_SUMMARIES.map((s) => ({ ...s }));
    // Arrancar con el perfil 2 activo en cookie
    // biome-ignore lint/suspicious/noDocumentCookie: fixture de cookie activa
    document.cookie = `${PROFILE_COOKIE_NAME}=2; path=/`;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url === "/api/profiles" && method === "GET") {
        return jsonReply(
          summaries.map(({ id, name, isDefault, createdAt, updatedAt }) => ({
            id,
            name,
            isDefault,
            createdAt,
            updatedAt,
          })),
        );
      }

      if (url === "/api/profiles/summaries" && method === "GET") {
        return jsonReply(summaries);
      }

      if (url === "/api/profiles/2" && method === "PATCH") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          name?: string;
          isDefault?: boolean;
        };
        summaries = summaries.map((s) => {
          if (s.id === "2") {
            return {
              ...s,
              ...(body.name !== undefined ? { name: body.name } : {}),
              ...(body.isDefault ? { isDefault: true } : {}),
            };
          }
          return body.isDefault ? { ...s, isDefault: false } : s;
        });
        summaries.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
        const target = summaries.find((s) => s.id === "2");
        return jsonReply({
          id: target?.id,
          name: target?.name,
          isDefault: target?.isDefault,
          createdAt: target?.createdAt,
          updatedAt: target?.updatedAt,
        });
      }

      if (url === "/api/profiles/2" && method === "DELETE") {
        summaries = summaries
          .filter((s) => s.id !== "2")
          .map((s) => (s.id === "1" ? { ...s, isDefault: true } : s));
        return jsonReply({
          deletedId: "2",
          fallbackProfileId: "1",
          promotedDefaultId: "1",
        });
      }

      return jsonReply({ error: "Not found" }, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ProfileProvider>
        <ProfilesPage />
      </ProfileProvider>,
    );

    const cards = await screen.findAllByTestId("profiles-page__card").catch(() =>
      waitFor(() => {
        const found = document.querySelectorAll('[data-id="profiles-page__card"]');
        expect(found.length).toBe(2);
        return Array.from(found) as HTMLElement[];
      }),
    );

    // Verificar resúmenes cuantitativos del perfil 1
    expect(cards[0].textContent).toContain("Principal");
    expect(cards[0].textContent).toContain("4");
    expect(cards[0].textContent).toContain("2");
    expect(cards[0].textContent).toContain("3");

    // Renombrar perfil 2 (validando vacío primero)
    const card2 = cards[1];
    fireEvent.click(within(card2).getByRole("button", { name: /Renombrar/i }));
    const dialog = await screen.findByRole("dialog");
    const nameInput = within(dialog).getByLabelText("Nombre del perfil");
    fireEvent.change(nameInput, { target: { value: "   " } });
    fireEvent.click(within(dialog).getByRole("button", { name: /Guardar/i }));
    expect(await within(dialog).findByRole("alert")).toBeTruthy();

    fireEvent.change(nameInput, { target: { value: "Backend Senior" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /Guardar/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.getByText("Backend Senior")).toBeTruthy());

    // Promover perfil 2 a predeterminado
    const updatedCard2 = Array.from(
      document.querySelectorAll('[data-id="profiles-page__card"]'),
    ).find((el) => el.textContent?.includes("Backend Senior")) as HTMLElement;
    fireEvent.click(
      within(updatedCard2).getByRole("button", { name: /Marcar como predeterminado/i }),
    );

    await waitFor(() => {
      const firstCard = document.querySelector('[data-id="profiles-page__card"]') as HTMLElement;
      expect(firstCard.textContent).toContain("Backend Senior");
      expect(firstCard.textContent).toContain("Predeterminado");
    });

    // Eliminar perfil activo (2) mediante ConfirmDialog
    const activeCard = document.querySelector('[data-id="profiles-page__card"]') as HTMLElement;
    fireEvent.click(within(activeCard).getByRole("button", { name: /Eliminar/i }));
    const confirm = await screen.findByRole("alertdialog");
    expect(confirm.textContent).toContain("Backend Senior");
    fireEvent.click(within(confirm).getByRole("button", { name: /Eliminar perfil/i }));

    await waitFor(() => {
      const remainingCards = document.querySelectorAll('[data-id="profiles-page__card"]');
      expect(remainingCards.length).toBe(1);
    });

    // Cookie y X-Profile-Id actualizados al perfil fallback (1), sin localStorage ni query param
    expect(readProfileCookie()).toBe("1");
    expect(getActiveProfileId()).toBe("1");
    expect(localStorage.length).toBe(0);
    expect(window.location.search).toBe("");

    // Con un solo perfil restante, eliminar está deshabilitado e informa el motivo
    const lastCard = document.querySelector('[data-id="profiles-page__card"]') as HTMLElement;
    const deleteBtn = within(lastCard).getByRole("button", {
      name: /Eliminar/i,
    }) as HTMLButtonElement;
    expect(deleteBtn.disabled).toBe(true);
    expect(lastCard.textContent).toMatch(/único perfil/i);
  });
});
