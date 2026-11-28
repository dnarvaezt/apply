// @vitest-environment happy-dom
import type { MoveStatusRequest, StatusChange, VacancyProcess } from "@apply/shared";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHANNELS, contact } from "../applications/fixtures";
import { HistoryPanel } from "./history-panel";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const change = (overrides: Partial<StatusChange>): StatusChange => ({
  id: "1",
  from: null,
  to: "applied",
  discardReason: null,
  note: null,
  channel: null,
  source: "manual",
  occurredAt: "2026-11-02T15:00:00.000Z",
  createdAt: "2026-11-02T15:00:00.000Z",
  ...overrides,
});

/** Servidor falso: guarda el proceso y aplica cada POST /status como lo haría la API. */
function serve(initial: VacancyProcess) {
  let process = initial;
  const moves: MoveStatusRequest[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), "http://x").pathname.replace(/^\/api/, "");
      if (path === "/channels") return reply(CHANNELS);
      if (path === "/vacancies/10/process") return reply(process);
      if (path === "/vacancies/10/status" && init?.method === "POST") {
        const req = JSON.parse(String(init.body)) as MoveStatusRequest;
        moves.push(req);
        const next = change({
          id: String(process.history.length + 1),
          from: process.status,
          to: req.to,
          discardReason: req.discardReason ?? null,
          note: req.note ?? null,
          channel: req.channel ?? null,
        });
        process = {
          ...process,
          status: req.to,
          discardReason: req.discardReason ?? null,
          history: [next, ...process.history],
        };
        return reply(process, 201);
      }
      return reply({ error: "falla" }, 500);
    }),
  );
  return moves;
}

const PROCESS: VacancyProcess = {
  vacancyId: "10",
  status: "applied",
  discardReason: null,
  history: [change({ note: "Enviado por el portal" })],
  contacts: [contact({ name: "Laura Gómez" })],
};

describe("HistoryPanel (#82, #92)", () => {
  it("muestra el estado actual, los pasos del flujo y los cambios con su nota, sin contactos", async () => {
    serve(PROCESS);
    render(<HistoryPanel vacancyId="10" />);

    const status = (await screen.findByText("Estado")).closest("[data-id='history-panel__status']");
    expect(within(status as HTMLElement).getByText("Postulada")).toBeTruthy();
    const steps = within(screen.getByRole("list", { name: "Pasos del proceso" })).getAllByRole(
      "listitem",
    );
    expect(steps).toHaveLength(7);
    expect(steps.map((s) => s.getAttribute("data-state"))).toEqual([
      "completed",
      "active",
      "inactive",
      "inactive",
      "inactive",
      "inactive",
      "inactive",
    ]);
    expect(steps[1]?.getAttribute("aria-current")).toBe("step");
    // Cada paso se ilustra con su ícono, no con un número (#92).
    for (const step of steps) {
      expect(step.querySelector("[data-slot='stepper-indicator'] svg")).toBeTruthy();
      expect(step.querySelector("[data-slot='stepper-indicator']")?.textContent).toBe("");
    }
    expect(screen.getByText("Enviado por el portal")).toBeTruthy();
    expect(screen.getByText("Inicio")).toBeTruthy();
    // Los contactos viven en su propio tab (#92).
    expect(screen.queryByText("Laura Gómez")).toBeNull();
  });

  it("Mover a… con nota y canal deja el nuevo estado arriba del historial", async () => {
    const moves = serve(PROCESS);
    render(<HistoryPanel vacancyId="10" />);
    fireEvent.click(await screen.findByRole("button", { name: "Mover a…" }));

    const dialog = await screen.findByRole("dialog");
    const select = within(dialog).getByLabelText("Nuevo estado") as HTMLSelectElement;
    // El estado actual no se ofrece: mover a él no cambia nada.
    expect(within(select).queryByRole("option", { name: "Postulada" })).toBeNull();
    fireEvent.change(select, { target: { value: "interview" } });
    fireEvent.change(within(dialog).getByLabelText("Canal"), { target: { value: "linkedin" } });
    fireEvent.change(within(dialog).getByLabelText("Nota (opcional)"), {
      target: { value: "Entrevista técnica el jueves" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mover" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(moves).toEqual([
      { to: "interview", note: "Entrevista técnica el jueves", channel: "linkedin" },
    ]);
    const items = screen.getAllByText(/Entrevista técnica el jueves|Enviado por el portal/);
    expect(items.map((i) => i.textContent)).toEqual([
      "Entrevista técnica el jueves",
      "Enviado por el portal",
    ]);
    expect(screen.getAllByText("LinkedIn", { exact: false }).length).toBeGreaterThan(0);
    expect(screen.getByText("Avanza")).toBeTruthy();
    const current = screen.getAllByRole("listitem").find((s) => s.getAttribute("aria-current"));
    expect(current?.textContent).toContain("Entrevista");
  });

  it("al elegir un paso abre Mover a… con ese estado ya elegido", async () => {
    const moves = serve(PROCESS);
    const onMoved = vi.fn();
    render(<HistoryPanel vacancyId="10" onMoved={onMoved} />);
    // El paso actual no se puede elegir: mover a él no cambia nada.
    await screen.findByRole("button", { name: "Mover a Oferta" });
    const current = screen
      .getAllByRole("listitem")
      .find((s) => s.getAttribute("aria-current"))
      ?.querySelector("button") as HTMLButtonElement;
    expect(current.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Mover a Oferta" }));

    const dialog = await screen.findByRole("dialog");
    const select = within(dialog).getByLabelText("Nuevo estado") as HTMLSelectElement;
    expect(select.value).toBe("offer");
    fireEvent.click(within(dialog).getByRole("button", { name: "Mover" }));

    await waitFor(() => expect(moves).toEqual([{ to: "offer" }]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // El encabezado de la vacante se entera del nuevo estado (#94).
    expect(onMoved).toHaveBeenCalledWith({ status: "offer", discardReason: null });
    const now = screen.getAllByRole("listitem").find((s) => s.getAttribute("aria-current"));
    expect(now?.textContent).toContain("Oferta");
  });

  it("reabrir Mover a… desde el botón empieza sin estado elegido", async () => {
    serve(PROCESS);
    render(<HistoryPanel vacancyId="10" />);
    fireEvent.click(await screen.findByRole("button", { name: "Mover a Oferta" }));
    fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Mover a…" }));
    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByLabelText("Nuevo estado") as HTMLSelectElement).value).toBe("");
  });

  it("con el proceso abierto, Descartada está a la vista y abre Mover a… con ella elegida", async () => {
    const moves = serve(PROCESS);
    render(<HistoryPanel vacancyId="10" />);
    fireEvent.click(await screen.findByRole("button", { name: "Mover a Descartada" }));

    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByLabelText("Nuevo estado") as HTMLSelectElement).value).toBe(
      "discarded",
    );
    const reason = within(dialog).getByLabelText("Motivo del descarte");
    expect(
      within(reason).getByRole("option", { name: /vacante cerrada — cancelada/ }),
    ).toBeTruthy();
    fireEvent.change(reason, { target: { value: "closed" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mover" }));

    await waitFor(() => expect(moves).toEqual([{ to: "discarded", discardReason: "closed" }]));
    // Ya descartada, el final alterno deja de ofrecerse: el camino termina en el descarte.
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Mover a Descartada" })).toBeNull(),
    );
  });

  it("descartar exige el motivo antes de habilitar Mover y lo muestra en el estado", async () => {
    const moves = serve(PROCESS);
    render(<HistoryPanel vacancyId="10" />);
    fireEvent.click(await screen.findByRole("button", { name: "Mover a…" }));
    const dialog = await screen.findByRole("dialog");

    fireEvent.change(within(dialog).getByLabelText("Nuevo estado"), {
      target: { value: "discarded" },
    });
    const submit = within(dialog).getByRole("button", { name: "Mover" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Motivo del descarte"), {
      target: { value: "withdrawn" },
    });
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);

    await waitFor(() => expect(moves).toEqual([{ to: "discarded", discardReason: "withdrawn" }]));
    const status = screen.getByText("Estado").closest("[data-id='history-panel__status']");
    expect(within(status as HTMLElement).getByText("Descartada (me retiré)")).toBeTruthy();
    // El camino termina en el descarte con su motivo; los pasos no alcanzados no se muestran.
    const steps = within(screen.getByRole("list", { name: "Pasos del proceso" })).getAllByRole(
      "listitem",
    );
    expect(steps.map((s) => [s.textContent, s.getAttribute("data-state")])).toEqual([
      ["Por postular", "completed"],
      ["Postulada", "completed"],
      ["Descartadame retiré", "active"],
    ]);
    expect(steps[2]?.getAttribute("aria-current")).toBe("step");
    expect(screen.getByText("Descarta")).toBeTruthy();
  });

  it("si el proceso no carga muestra el error y Reintentar", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => reply({ error: "Vacante no encontrada" }, 404)),
    );
    render(<HistoryPanel vacancyId="10" />);
    expect((await screen.findByRole("alert")).textContent).toContain("Vacante no encontrada");
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
  });
});
