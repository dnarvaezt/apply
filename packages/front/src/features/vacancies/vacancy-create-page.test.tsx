// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { vacancy } from "./fixtures";
import { VacancyCreatePage } from "./vacancy-create-page";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("VacancyCreatePage registro manual y duplicados (#111 AC-006)", () => {
  it("muestra aviso consultivo no bloqueante, maneja 409 con enlace y crea vacante manual sin IA", async () => {
    const existing = vacancy({
      id: "14",
      title: "Backend Senior",
      company: "ACME",
      sourceUrl: "https://www.linkedin.com/jobs/view/777888/",
    });
    const onCreated = vi.fn();
    let postCount = 0;
    const bodies: Record<string, unknown>[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (method === "GET" && url.startsWith("/api/vacancies")) {
          return reply([existing]);
        }
        if (method === "POST" && url === "/api/vacancies") {
          postCount += 1;
          const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
          bodies.push(body);
          if (postCount === 1) {
            return reply(
              {
                error: "Ya hay una vacante activa con la misma URL en este perfil",
                existingVacancyId: "14",
              },
              409,
            );
          }
          return reply(vacancy({ id: "15", title: String(body.title), salary: "USD 6k" }));
        }
        return reply({ error: "unexpected" }, 500);
      }),
    );

    render(<VacancyCreatePage onCreated={onCreated} />);

    fireEvent.click(screen.getByRole("tab", { name: "Registro manual" }));
    fireEvent.change(screen.getByLabelText("Título *"), { target: { value: "Backend Senior" } });
    fireEvent.change(screen.getByLabelText("Empresa"), { target: { value: "ACME" } });
    fireEvent.change(screen.getByLabelText("Salario"), { target: { value: "USD 6k" } });
    fireEvent.change(screen.getByLabelText("Modalidad"), { target: { value: "remote" } });
    fireEvent.change(screen.getByLabelText("URL original"), {
      target: { value: "https://www.linkedin.com/jobs/search/?currentJobId=777888" },
    });

    // Aviso consultivo no bloqueante
    const advisory = await screen.findByText(/Posible duplicado/);
    expect(advisory).toBeTruthy();
    const saveBtn = screen.getByRole("button", { name: "Guardar vacante" }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(false);

    // Primer envío -> 409 con enlace directo a /vacancies/14
    fireEvent.click(saveBtn);
    expect(
      await screen.findByText("Ya hay una vacante activa con la misma URL en este perfil"),
    ).toBeTruthy();
    const conflictLink = screen.getByRole("link", { name: /Abrir vacante existente/ });
    expect(conflictLink.getAttribute("href")).toBe("/vacancies/14");

    // Segundo envío cambiando URL -> éxito
    fireEvent.change(screen.getByLabelText("URL original"), {
      target: { value: "https://example.com/jobs/new" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar vacante" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    expect(bodies[1]).toMatchObject({
      mode: "manual",
      title: "Backend Senior",
      company: "ACME",
      salary: "USD 6k",
      modality: "remote",
      sourceUrl: "https://example.com/jobs/new",
    });
  });
});
