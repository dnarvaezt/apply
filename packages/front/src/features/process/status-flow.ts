import { type StatusChange, VACANCY_STATUSES, type VacancyProcess } from "@apply/shared";

/** Pasos del flujo, en orden. «Descartada» no es un paso: corta el flujo donde ocurre. */
export const FLOW_STATUSES = VACANCY_STATUSES.filter((s) => s !== "discarded");
export type FlowStatus = (typeof FLOW_STATUSES)[number];

const stepOf = (status: FlowStatus) => FLOW_STATUSES.indexOf(status) + 1;

/** Último estado del flujo antes del descarte; sin historial, el primero. */
function cutAt(history: StatusChange[]): FlowStatus {
  for (const change of history) {
    if (change.from && change.from !== "discarded") return change.from;
  }
  return FLOW_STATUSES[0];
}

/** Paso actual del stepper (desde 1) y si la vacante se descartó en él. */
export function flowPosition({ status, history }: Pick<VacancyProcess, "status" | "history">): {
  step: number;
  cut: boolean;
} {
  if (status === "discarded") return { step: stepOf(cutAt(history)), cut: true };
  return { step: stepOf(status), cut: false };
}

export type MoveDirection = "start" | "forward" | "backward" | "discard" | "reopen";

/** Hacia dónde movió el cambio la vacante dentro del flujo. */
export function moveDirection({ from, to }: StatusChange): MoveDirection {
  if (from === null) return "start";
  if (to === "discarded") return "discard";
  if (from === "discarded") return "reopen";
  return stepOf(to) > stepOf(from) ? "forward" : "backward";
}
