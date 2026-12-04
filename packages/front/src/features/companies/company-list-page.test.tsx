// @vitest-environment happy-dom
import type { CompanyWithCounts } from "@apply/shared";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CompanyListPage } from "./company-list-page";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function makeCompany(overrides: Partial<CompanyWithCounts> = {}): CompanyWithCounts {
  return {
    id: "1",
    name: "ACME S.A.",
    websiteUrl: "https://acme.example",
    sector: "Fintech",
    location: "Bogotá",
    notes: "Notas",
    archivedAt: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    vacanciesCount: 2,
    contactsCount: 1,
    ...overrides,
  };
}

describe("CompanyListPage (#110 AC-006)", () => {
  it("lista empresas con sus conteos, enlaza a /companies/:id y permite filtrar y buscar", async () => {
    const requestedUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.includes("archived=archived")) {
          return reply([
            makeCompany({
              id: "2",
              name: "OldCorp",
              archivedAt: "2026-12-02T00:00:00.000Z",
              vacanciesCount: 0,
              contactsCount: 0,
            }),
          ]);
        }
        return reply([makeCompany()]);
      }),
    );

    render(<CompanyListPage onOpenCompany={vi.fn()} />);

    const link = (await screen.findByText("ACME S.A.")).closest("a");
    expect(link?.getAttribute("href")).toBe("/companies/1");
    expect(screen.getByText("2 vacantes")).toBeTruthy();
    expect(screen.getByText("1 contacto")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Mostrar"), { target: { value: "archived" } });
    expect(await screen.findByText("OldCorp")).toBeTruthy();
    expect(screen.getByText("Archivada")).toBeTruthy();

    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar empresas" }), {
      target: { value: "old" },
    });
    await waitFor(() =>
      expect(requestedUrls.some((u) => u === "/api/companies?archived=archived&q=old")).toBe(true),
    );
  });

  it("crea una empresa y maneja conflicto 409 ofreciendo abrir o restaurar la existente", async () => {
    const onOpenCompany = vi.fn();
    let createAttempt = 0;
    const unarchiveCalls: string[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (method === "GET") return reply([makeCompany()]);
        if (method === "POST" && url === "/api/companies") {
          createAttempt += 1;
          if (createAttempt === 1) {
            return reply(
              {
                error: "Ya existe una empresa con ese nombre en este perfil",
                existingId: "7",
                archived: false,
              },
              409,
            );
          }
          return reply(
            {
              error: "Ya existe una empresa archivada con ese nombre en este perfil",
              existingId: "8",
              archived: true,
            },
            409,
          );
        }
        if (method === "POST" && url === "/api/companies/8/unarchive") {
          unarchiveCalls.push(url);
          return reply(makeCompany({ id: "8", name: "Archivada SA", archivedAt: null }));
        }
        return reply({ error: "unexpected" }, 500);
      }),
    );

    render(<CompanyListPage onOpenCompany={onOpenCompany} />);
    await screen.findByText("ACME S.A.");

    // Primer conflicto 409: empresa activa -> ofrece Abrir empresa
    fireEvent.click(screen.getByRole("button", { name: /Nueva empresa/ }));
    fireEvent.change(screen.getByLabelText("Nombre *"), { target: { value: "ACME" } });
    fireEvent.click(screen.getByRole("button", { name: "Crear empresa" }));

    expect(
      await screen.findByText("Ya existe una empresa con ese nombre en este perfil"),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Restaurar empresa" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Abrir empresa" }));
    expect(onOpenCompany).toHaveBeenCalledWith("7");

    // Segundo conflicto 409: empresa archivada -> ofrece Restaurar empresa
    fireEvent.click(screen.getByRole("button", { name: /Nueva empresa/ }));
    fireEvent.change(screen.getByLabelText("Nombre *"), { target: { value: "Archivada SA" } });
    fireEvent.click(screen.getByRole("button", { name: "Crear empresa" }));

    expect(
      await screen.findByText("Ya existe una empresa archivada con ese nombre en este perfil"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restaurar empresa" }));

    await waitFor(() => expect(unarchiveCalls).toEqual(["/api/companies/8/unarchive"]));
    expect(onOpenCompany).toHaveBeenCalledWith("8");
  });
});
