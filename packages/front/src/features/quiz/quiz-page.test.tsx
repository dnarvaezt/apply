// @vitest-environment happy-dom
import type { QuizEntry } from "@apply/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuizHistoryList } from "./quiz-history-list";
import { QuizQaCard } from "./quiz-qa-card";
import { QuizUrlForm } from "./quiz-url-form";

afterEach(cleanup);

const SAMPLE_ENTRY: QuizEntry = {
  id: "qa-1",
  timestamp: "2026-12-02 18:00:00",
  pageId: 2,
  title: "Algoritmos",
  url: "https://quiz.test/algo",
  source: "dom",
  hasImage: false,
  elapsedSeconds: 1.4,
  question: "¿Complejidad de búsqueda binaria?",
  answer: "O(log n)",
};

describe("Quiz UI components", () => {
  it("QuizUrlForm valida campo vacío y envía URL válida", () => {
    const onStart = vi.fn(() => true);
    const onStop = vi.fn();
    render(
      <QuizUrlForm
        status="idle"
        targetUrl={null}
        wsConnected={true}
        onStart={onStart}
        onStop={onStop}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Vigilar URL/i }));
    expect(screen.getByRole("alert").textContent).toContain("Ingresa la URL");
    expect(onStart).not.toHaveBeenCalled();

    const input = screen.getByLabelText(/URL del cuestionario/i);
    fireEvent.change(input, { target: { value: "https://quiz.test/1" } });
    fireEvent.click(screen.getByRole("button", { name: /Vigilar URL/i }));
    expect(onStart).toHaveBeenCalledWith("https://quiz.test/1");
  });

  it("QuizQaCard muestra estado vacío, skeleton cargando y pregunta/respuesta activa", () => {
    const { rerender } = render(
      <QuizQaCard status="idle" targetUrl={null} page={null} entry={null} />,
    );
    expect(screen.getByText("Sin cuestionario activo")).toBeTruthy();

    rerender(
      <QuizQaCard status="analyzing" targetUrl="https://quiz.test/algo" page={null} entry={null} />,
    );
    expect(screen.getByText("Analizando cuestionario…")).toBeTruthy();

    rerender(
      <QuizQaCard
        status="watching"
        targetUrl="https://quiz.test/algo"
        page={null}
        entry={SAMPLE_ENTRY}
      />,
    );
    expect(screen.getByText("¿Complejidad de búsqueda binaria?")).toBeTruthy();
    expect(screen.getByText("O(log n)")).toBeTruthy();
  });

  it("QuizHistoryList permite seleccionar una respuesta previa", () => {
    const onSelect = vi.fn();
    render(<QuizHistoryList history={[SAMPLE_ENTRY]} activeId="qa-1" onSelect={onSelect} />);
    const item = screen.getByRole("button", { name: /Complejidad de búsqueda binaria/i });
    expect(item.getAttribute("aria-current")).toBe("true");
    fireEvent.click(item);
    expect(onSelect).toHaveBeenCalledWith("qa-1");
  });
});
