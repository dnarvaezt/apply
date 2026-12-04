// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { vacancy } from "./fixtures";
import { VacancyListPage } from "./vacancy-list-page";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** La frontera es HTTP: vacantes y CVs por ruta. */
function serve(routes: Record<string, unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), "http://x").pathname.replace(/^\/api/, "");
      return path in routes ? reply(routes[path]) : reply({ error: "falla" }, 500);
    }),
  );
}

const cv = (id: string, vacancyId: string) => ({
  id,
  vacancyId,
  title: id,
  createdAt: "2026-11-21T10:00:00.000Z",
  updatedAt: "2026-11-21T10:00:00.000Z",
});

describe("VacancyListPage (#73)", () => {
  it("lista cada vacante con su estado, sus CVs y el enlace a su detalle", async () => {
    serve({
      "/vacancies": [
        vacancy({ id: "10", title: "Ingeniera Backend", company: "ACME", status: "interview" }),
        vacancy({ id: "11", title: "Diseñadora", company: "Nequi" }),
      ],
      "/cvs": [cv("a", "10"), cv("b", "10")],
    });
    render(<VacancyListPage />);

    const backend = (await screen.findByText("Ingeniera Backend")).closest("a");
    expect(backend?.getAttribute("href")).toBe("/vacancies/10");
    expect(within(backend as HTMLElement).getByText("Entrevista")).toBeTruthy();
    expect(within(backend as HTMLElement).getByText("2 CVs")).toBeTruthy();
    const design = screen.getByText("Diseñadora").closest("a") as HTMLElement;
    expect(within(design).getByText("Por postular")).toBeTruthy();
    expect(screen.getByText("2 ingresadas")).toBeTruthy();
  });

  it("filtra por empresa sin distinguir tildes y avisa si nada coincide", async () => {
    serve({
      "/vacancies": [
        vacancy({ id: "10", title: "Ingeniera Backend", company: "ACME" }),
        vacancy({ id: "11", title: "Diseñadora", company: "Nequi" }),
      ],
      "/cvs": [],
    });
    render(<VacancyListPage />);
    const search = await screen.findByRole("searchbox", { name: "Buscar vacantes" });

    fireEvent.change(search, { target: { value: "disenadora" } });
    expect(screen.queryByText("Ingeniera Backend")).toBeNull();
    expect(screen.getByText("Diseñadora")).toBeTruthy();

    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.getByText("Ninguna vacante coincide")).toBeTruthy();
  });

  it("filtra por estado, cuenta las vacantes de cada uno y muestra el motivo del descarte (#82)", async () => {
    serve({
      "/vacancies": [
        vacancy({ id: "10", title: "Ingeniera Backend", status: "interview" }),
        vacancy({ id: "11", title: "Diseñadora", status: "discarded", discardReason: "closed" }),
      ],
      "/cvs": [],
    });
    render(<VacancyListPage />);
    const filter = (await screen.findByLabelText("Estado")) as HTMLSelectElement;
    expect(within(filter).getByRole("option", { name: "Entrevista (1)" })).toBeTruthy();
    expect(screen.getByText("Descartada (vacante cerrada)")).toBeTruthy();

    fireEvent.change(filter, { target: { value: "interview" } });
    expect(screen.getByText("Ingeniera Backend")).toBeTruthy();
    expect(screen.queryByText("Diseñadora")).toBeNull();

    fireEvent.change(filter, { target: { value: "offer" } });
    expect(screen.getByText("Ninguna vacante coincide")).toBeTruthy();
  });

  it("sin vacantes invita a crear la primera", async () => {
    serve({ "/vacancies": [], "/cvs": [] });
    render(<VacancyListPage />);

    expect(await screen.findByText("Aún no hay vacantes")).toBeTruthy();
    const links = screen.getAllByRole("link", { name: "Nueva vacante" });
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["/vacancies/new", "/vacancies/new"]);
  });

  it("si la carga falla muestra el error y Reintentar", async () => {
    serve({});
    render(<VacancyListPage />);

    expect((await screen.findByRole("alert")).textContent).toContain(
      "No se pudieron cargar las vacantes",
    );
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
  });

  it("permite filtrar Activas/Archivadas/Todas, ordenar y mantiene un único <Link> por VacancyCard (#110 AC-007, AC-008)", async () => {
    const requestedUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.startsWith("/api/cvs")) return reply([]);
        if (url.includes("archived=archived")) {
          return reply([
            vacancy({
              id: "20",
              title: "Staff Engineer",
              company: "Nequi",
              companyId: "3",
              archivedAt: "2026-12-03T00:00:00.000Z",
            }),
          ]);
        }
        return reply([
          vacancy({ id: "10", title: "Ingeniera Backend", company: "ACME", companyId: "1" }),
        ]);
      }),
    );

    render(<VacancyListPage />);
    const cardLink = (await screen.findByText("Ingeniera Backend")).closest("a");
    expect(cardLink?.getAttribute("href")).toBe("/vacancies/10");
    // Ningún <a> anidado dentro de VacancyCard
    expect(cardLink?.querySelectorAll("a").length).toBe(0);

    fireEvent.change(screen.getByLabelText("Mostrar"), { target: { value: "archived" } });
    expect(await screen.findByText("Staff Engineer")).toBeTruthy();
    expect(screen.getByText("Archivada")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Orden"), { target: { value: "company" } });
    await waitFor(() =>
      expect(requestedUrls.some((u) => u === "/api/vacancies?archived=archived&sort=company")).toBe(
        true,
      ),
    );
  });
});
