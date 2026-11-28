// @vitest-environment happy-dom
import type { VacancyProcess } from "@apply/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHANNELS, contact } from "../applications/fixtures";
import { ContactsTab } from "./contacts-tab";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const PROCESS: VacancyProcess = {
  vacancyId: "10",
  status: "applied",
  discardReason: null,
  history: [],
  contacts: [contact({ name: "Laura Gómez" })],
};

describe("ContactsTab (#92)", () => {
  it("lista los contactos de la vacante y ofrece agregar otro", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).endsWith("/channels") ? reply(CHANNELS) : reply(PROCESS),
      ),
    );
    render(<ContactsTab vacancyId="10" />);
    expect(await screen.findByText("Laura Gómez")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Agregar contacto" })).toBeTruthy();
  });

  it("si no cargan muestra el error y Reintentar", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => reply({ error: "Vacante no encontrada" }, 404)),
    );
    render(<ContactsTab vacancyId="10" />);
    expect((await screen.findByRole("alert")).textContent).toContain("Vacante no encontrada");
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
  });
});
