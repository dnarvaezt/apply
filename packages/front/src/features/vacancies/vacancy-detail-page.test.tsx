// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { vacancy } from "./fixtures";
import { VacancyDetailPage } from "./vacancy-detail-page";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("VacancyDetailPage archivado (#110 AC-008)", () => {
  it("archiva con confirmación, restaura y maneja conflicto 409 preservando el botón exacto Eliminar", async () => {
    let current = vacancy({ id: "10", title: "Backend Senior", archivedAt: null });
    let unarchiveConflict = true;
    const calls: string[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        calls.push(`${method} ${url}`);
        if (method === "GET" && url === "/api/vacancies/10") return reply(current);
        if (method === "GET" && url === "/api/cvs") return reply([]);
        if (method === "GET" && url === "/api/vacancies/10/match") {
          return reply({ vacancyId: "10", coverage: 0.8, requirements: [], chunks: [] });
        }
        if (method === "POST" && url === "/api/vacancies/10/archive") {
          current = { ...current, archivedAt: "2026-12-03T00:00:00.000Z" };
          return reply(current);
        }
        if (method === "POST" && url === "/api/vacancies/10/unarchive") {
          if (unarchiveConflict) {
            unarchiveConflict = false;
            return reply(
              {
                error: "Ya hay una vacante activa con la misma URL en este perfil",
                existingVacancyId: "22",
              },
              409,
            );
          }
          current = { ...current, archivedAt: null };
          return reply(current);
        }
        return reply({ error: "unexpected" }, 500);
      }),
    );

    render(<VacancyDetailPage id="10" tab="vacancy" onSelectTab={vi.fn()} onDeleted={vi.fn()} />);

    expect(await screen.findByRole("heading", { name: "Backend Senior" })).toBeTruthy();
    // El botón exacto Eliminar sigue intacto
    expect(screen.getByRole("button", { name: "Eliminar" })).toBeTruthy();

    // Archivar con confirmación
    fireEvent.click(screen.getByRole("button", { name: "Archivar" }));
    fireEvent.click(await screen.findByRole("button", { name: "Archivar vacante" }));
    await waitFor(() => expect(calls).toContain("POST /api/vacancies/10/archive"));
    expect(await screen.findByText("Archivada")).toBeTruthy();

    // Restaurar -> 409 muestra alerta con enlace a /vacancies/22
    fireEvent.click(screen.getByRole("button", { name: "Restaurar" }));
    expect(
      await screen.findByText("Ya hay una vacante activa con la misma URL en este perfil"),
    ).toBeTruthy();
    const conflictLink = screen.getByRole("link", { name: /Abrir vacante activa/ });
    expect(conflictLink.getAttribute("href")).toBe("/vacancies/22");

    // Segundo intento de restaurar -> éxito
    fireEvent.click(screen.getByRole("button", { name: "Restaurar" }));
    await waitFor(() => expect(screen.queryByText("Archivada")).toBeNull());
    expect(screen.getByRole("button", { name: "Archivar" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Eliminar" })).toBeTruthy();
  });
});
