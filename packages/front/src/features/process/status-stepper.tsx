import type { DiscardReason, VacancyProcess, VacancyStatus } from "@apply/shared";
import { cn } from "cn";
import {
  Ban,
  Bookmark,
  Check,
  ClipboardCheck,
  Handshake,
  Hourglass,
  LogOut,
  type LucideIcon,
  MessagesSquare,
  Send,
  Trophy,
  Users,
  UserX,
  X,
} from "lucide-react";
import {
  Stepper,
  StepperIndicator,
  StepperItem,
  StepperSeparator,
} from "@/components/reui/stepper";
import { useIsMobile } from "@/hooks/use-mobile";
import { DISCARD_LABEL, STATUS_LABEL } from "./process-labels";
import { FLOW_STATUSES, type FlowStatus, flowPosition } from "./status-flow";

/** Ícono de cada paso: guardada, postulada, en contacto, entrevista, prueba, oferta, contratada. */
const STEP_ICON: Record<FlowStatus, LucideIcon> = {
  to_apply: Bookmark,
  applied: Send,
  contacted: MessagesSquare,
  interview: Users,
  assessment: ClipboardCheck,
  offer: Handshake,
  hired: Trophy,
};

/** Ícono del final de un descarte, según quién lo cerró y por qué. */
const DISCARD_ICON: Record<DiscardReason, LucideIcon> = {
  rejected: UserX,
  withdrawn: LogOut,
  closed: Ban,
  no_response: Hourglass,
};

interface Step {
  key: VacancyStatus;
  label: string;
  /** Motivo del descarte, bajo el título del paso final. */
  detail?: string;
  icon: LucideIcon;
}

/**
 * Pasos que muestra el stepper. En curso o contratada: el flujo completo. Descartada: los
 * pasos alcanzados y, al final, el descarte con su motivo; los que no se alcanzaron no van.
 */
function stepsOf(process: Pick<VacancyProcess, "status" | "history" | "discardReason">): {
  steps: Step[];
  current: number;
  cut: boolean;
} {
  const { step, cut } = flowPosition(process);
  const flow = (cut ? FLOW_STATUSES.slice(0, step) : FLOW_STATUSES).map((status) => ({
    key: status,
    label: STATUS_LABEL[status],
    icon: STEP_ICON[status],
  }));
  if (!cut) return { steps: flow, current: step, cut };
  const reason = process.discardReason;
  const end: Step = {
    key: "discarded" as const,
    label: STATUS_LABEL.discarded,
    detail: reason ? DISCARD_LABEL[reason] : undefined,
    icon: reason ? DISCARD_ICON[reason] : X,
  };
  return { steps: [...flow, end], current: flow.length + 1, cut };
}

/**
 * Camino de la vacante: los pasos recorridos, el actual y los que faltan. Termina en
 * «Contratada» o, si se descartó, en un paso final con el motivo. Horizontal en escritorio,
 * vertical en móvil. Cada paso distinto del actual abre «Mover a…» con ese estado elegido.
 */
export function StatusStepper({
  process,
  onSelect,
}: {
  process: Pick<VacancyProcess, "status" | "history" | "discardReason">;
  onSelect: (status: VacancyStatus) => void;
}) {
  const vertical = useIsMobile();
  const { steps, current, cut } = stepsOf(process);
  const last = steps.length;

  const flow = (
    <Stepper
      value={current}
      orientation={vertical ? "vertical" : "horizontal"}
      indicators={{ completed: <Check className="size-4" aria-hidden="true" /> }}
      role="list"
      aria-label="Pasos del proceso"
      className="group/stepper-nav flex data-[orientation=vertical]:flex-col"
      data-id="status-stepper__flow"
    >
      {steps.map(({ key, label, detail, icon: Icon }, index) => {
        const step = index + 1;
        const isCurrent = step === current;
        const isDiscard = cut && step === last;
        return (
          <StepperItem
            key={key}
            step={step}
            completed={step === last && isCurrent && !cut}
            role="listitem"
            aria-current={isCurrent ? "step" : undefined}
            className="items-start group-data-[orientation=horizontal]/stepper-nav:items-start"
            data-id="status-stepper__step"
          >
            <button
              type="button"
              disabled={isCurrent}
              onClick={() => onSelect(key)}
              aria-label={isCurrent ? undefined : `Mover a ${label}`}
              className="flex items-center gap-2 rounded-md p-1 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring enabled:cursor-pointer enabled:hover:bg-muted disabled:cursor-default group-data-[orientation=horizontal]/stepper-nav:w-20 group-data-[orientation=horizontal]/stepper-nav:flex-col group-data-[orientation=horizontal]/stepper-nav:text-center"
              data-id="status-stepper__select"
            >
              <StepperIndicator
                className={cn(
                  "size-8",
                  isDiscard && "data-[state=active]:bg-destructive data-[state=active]:text-white",
                )}
              >
                <Icon className="size-4" aria-hidden="true" />
              </StepperIndicator>
              <span className="flex flex-col text-xs leading-tight">
                <span
                  className={cn(
                    isCurrent ? "font-medium" : "text-muted-foreground",
                    isDiscard && "text-destructive",
                  )}
                >
                  {label}
                </span>
                {detail && <span className="text-destructive">{detail}</span>}
              </span>
            </button>
            {step < last && (
              <StepperSeparator className="group-data-[orientation=horizontal]/stepper-nav:mt-4 group-data-[orientation=vertical]/stepper-nav:ms-3.75 group-data-[orientation=vertical]/stepper-nav:h-5 data-[state=completed]:bg-primary" />
            )}
          </StepperItem>
        );
      })}
    </Stepper>
  );
  if (cut) return <div data-id="status-stepper">{flow}</div>;

  // Mientras el proceso sigue abierto, el otro final posible está a la vista: descartarla.
  return (
    <div
      className="flex flex-col gap-3 md:flex-row md:items-start md:gap-4"
      data-id="status-stepper"
    >
      <div className="min-w-0 flex-1" data-id="status-stepper__flow-wrap">
        {flow}
      </div>
      <button
        type="button"
        onClick={() => onSelect("discarded")}
        aria-label="Mover a Descartada"
        className="flex items-center gap-2 rounded-md border border-dashed border-destructive/40 p-2 text-start text-xs leading-tight outline-none focus-visible:ring-2 focus-visible:ring-ring hover:bg-destructive/5 md:w-28 md:flex-col md:text-center"
        data-id="status-stepper__discard"
      >
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-destructive/40 text-destructive">
          <Ban className="size-4" aria-hidden="true" />
        </span>
        <span className="flex flex-col">
          <span className="font-medium text-destructive">{STATUS_LABEL.discarded}</span>
          <span className="text-muted-foreground">no sigo, cancelada o cerrada</span>
        </span>
      </button>
    </div>
  );
}
