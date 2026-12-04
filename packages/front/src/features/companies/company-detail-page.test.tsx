// @vitest-environment happy-dom
import type { CompanyDetail } from "@apply/shared";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { vacancy } from "@/features/vacancies/fixtures";
import { CompanyDetailPage } from "./company-detail-page";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function makeDetail(overrides: Partial<CompanyDetail> = {}): CompanyDetail {
  return {
    id: "5",
    name: "ACME S.A.",
    websiteUrl: "https://acme.example",
    sector: "Fintech",
    location: "Bogotá",
    notes: "Buen equipo",
    archivedAt: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    vacancies: [
      vacancy({ id: "10", companyId: "5", company: "ACME S.A.", title: "Backend Senior" }),
    ],
    contacts: [
      {
        id: "3",
        name: "Laura Gómez",
        title: "Recruiter",
        email: "laura@acme.example",
        phone: "+57 300 000 0000",
        profileUrl: "https://linkedin.com/in/laura",
        notes: "Muy amable",
        company: "ACME S.A.",
        createdAt: "2026-12-01T12:00:00.000Z",
      },
    ],
    ...overrides,
  };
}

describe("CompanyDetailPage (#110 AC-006)", () => {
  it("muestra datos, vacantes y contactos, permite editar y archivar/restaurar con confirmación", async () => {
    let current = makeDetail();
    const calls: string[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        calls.push(`${method} ${url}`);
        if (method === "GET" && url === "/api/companies/5") return reply(current);
        if (method === "PATCH" && url === "/api/companies/5") {
          const patch = JSON.parse(String(init?.body)) as Partial<CompanyDetail>;
          current = { ...current, ...patch };
          return reply(current);
        }
        if (method === "POST" && url === "/api/companies/5/archive") {
          current = { ...current, archivedAt: "2026-12-03T00:00:00.000Z" };
          return reply(current);
        }
        if (method === "POST" && url === "/api/companies/5/unarchive") {
          current = { ...current, archivedAt: null };
          return reply(current);
        }
        return reply({ error: "unexpected" }, 500);
      }),
    );

    render(<CompanyDetailPage id="5" />);

    expect(await screen.findByRole("heading", { name: "ACME S.A." })).toBeTruthy();
    const vacancyLink = screen.getByText("Backend Senior").closest("a");
    expect(vacancyLink?.getAttribute("href")).toBe("/vacancies/10");
    expect(screen.getByText("Laura Gómez")).toBeTruthy();
    expect(screen.getByText("laura@acme.example")).toBeTruthy();

    // Editar sector y guardar
    fireEvent.change(screen.getByLabelText("Sector"), { target: { value: "Cloud" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await waitFor(() => expect(calls).toContain("PATCH /api/companies/5"));

    // Archivar con confirmación
    fireEvent.click(screen.getByRole("button", { name: "Archivar" }));
    fireEvent.click(await screen.findByRole("button", { name: "Archivar empresa" }));
    await waitFor(() => expect(calls).toContain("POST /api/companies/5/archive"));
    expect(await screen.findByText("Archivada")).toBeTruthy();

    // Restaurar con confirmación
    fireEvent.click(screen.getByRole("button", { name: "Restaurar" }));
    fireEvent.click(await screen.findByRole("button", { name: "Restaurar empresa" }));
    await waitFor(() => expect(calls).toContain("POST /api/companies/5/unarchive"));
    await waitFor(() => expect(screen.queryByText("Archivada")).toBeNull());
  });
});
