import type { StatusChange, VacancyProcess } from "@apply/shared";
import { describe, expect, it } from "vitest";
import { FLOW_STATUSES, flowPosition, moveDirection } from "./status-flow";

const change = (from: StatusChange["from"], to: StatusChange["to"]): StatusChange => ({
  id: `${from}-${to}`,
  from,
  to,
  discardReason: null,
  note: null,
  channel: null,
  source: "manual",
  occurredAt: "2026-11-02T15:00:00.000Z",
  createdAt: "2026-11-02T15:00:00.000Z",
});

const process = (
  status: VacancyProcess["status"],
  history: StatusChange[] = [],
): Pick<VacancyProcess, "status" | "history"> => ({ status, history });

describe("flujo de estados (#92)", () => {
  it("los pasos son los estados en orden, sin «Descartada»", () => {
    expect(FLOW_STATUSES).toEqual([
      "to_apply",
      "applied",
      "contacted",
      "interview",
      "assessment",
      "offer",
      "hired",
    ]);
  });

  it("la posición es el paso del estado actual", () => {
    expect(flowPosition(process("to_apply"))).toEqual({ step: 1, cut: false });
    expect(flowPosition(process("interview"))).toEqual({ step: 4, cut: false });
    expect(flowPosition(process("hired"))).toEqual({ step: 7, cut: false });
  });

  it("descartada se corta en el paso desde el que se descartó", () => {
    const history = [change("interview", "discarded"), change("applied", "interview")];
    expect(flowPosition(process("discarded", history))).toEqual({ step: 4, cut: true });
  });

  it("un descarte sin estado previo se corta en el primer paso", () => {
    expect(flowPosition(process("discarded", [change(null, "discarded")]))).toEqual({
      step: 1,
      cut: true,
    });
    expect(flowPosition(process("discarded"))).toEqual({ step: 1, cut: true });
  });

  it("la dirección del cambio dice si avanza, retrocede, descarta o reabre", () => {
    expect(moveDirection(change(null, "applied"))).toBe("start");
    expect(moveDirection(change("applied", "interview"))).toBe("forward");
    expect(moveDirection(change("interview", "contacted"))).toBe("backward");
    expect(moveDirection(change("offer", "discarded"))).toBe("discard");
    expect(moveDirection(change("discarded", "applied"))).toBe("reopen");
  });
});
