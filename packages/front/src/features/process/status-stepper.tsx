import type { DiscardReason, VacancyProcess } from "@apply/shared";
import { cn } from "cn";
import {
  Bookmark,
  Check,
  ClipboardCheck,
  Handshake,
  type LucideIcon,
  MessagesSquare,
  Send,
  Trophy,
  Users,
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

/**
 * Pasos del flujo de la vacante: los recorridos, el actual y los que faltan. Si se descartó,
 * el paso donde se cortó lo dice. Horizontal en escritorio, vertical en móvil.
 */
export function StatusStepper({
  process,
}: {
  process: Pick<VacancyProcess, "status" | "history" | "discardReason">;
}) {
  const vertical = useIsMobile();
  const { step: current, cut } = flowPosition(process);
  const last = FLOW_STATUSES.length;

  return (
    <Stepper
      value={current}
      orientation={vertical ? "vertical" : "horizontal"}
      indicators={{
        completed: <Check className="size-4" aria-hidden="true" />,
        active: cut && <X className="size-4" aria-hidden="true" />,
      }}
      role="list"
      aria-label="Pasos del proceso"
      className="group/stepper-nav flex data-[orientation=vertical]:flex-col"
      data-id="status-stepper"
    >
      {FLOW_STATUSES.map((status, index) => {
        const step = index + 1;
        const isCurrent = step === current;
        const Icon = STEP_ICON[status];
        return (
          <StepperItem
            key={status}
            step={step}
            completed={step === last && isCurrent}
            role="listitem"
            aria-current={isCurrent ? "step" : undefined}
            className="items-start group-data-[orientation=horizontal]/stepper-nav:items-start"
            data-id="status-stepper__step"
          >
            <div className="flex items-center gap-2 group-data-[orientation=horizontal]/stepper-nav:w-20 group-data-[orientation=horizontal]/stepper-nav:flex-col group-data-[orientation=horizontal]/stepper-nav:text-center">
              <StepperIndicator
                className={cn(
                  "size-8",
                  cut &&
                    isCurrent &&
                    "data-[state=active]:bg-destructive data-[state=active]:text-white",
                )}
              >
                <Icon className="size-4" aria-hidden="true" />
              </StepperIndicator>
              <StepLabel
                label={STATUS_LABEL[status]}
                isCurrent={isCurrent}
                discardReason={cut && isCurrent ? process.discardReason : undefined}
              />
            </div>
            {step < last && (
              <StepperSeparator className="group-data-[orientation=horizontal]/stepper-nav:mt-4 group-data-[orientation=vertical]/stepper-nav:ms-3.75 group-data-[orientation=vertical]/stepper-nav:h-5 data-[state=completed]:bg-primary" />
            )}
          </StepperItem>
        );
      })}
    </Stepper>
  );
}

function StepLabel({
  label,
  isCurrent,
  discardReason,
}: {
  label: string;
  isCurrent: boolean;
  discardReason?: DiscardReason | null;
}) {
  return (
    <span className="flex flex-col text-xs leading-tight">
      <span className={isCurrent ? "font-medium" : "text-muted-foreground"}>{label}</span>
      {discardReason !== undefined && (
        <span className="text-destructive">
          Descartada{discardReason && ` (${DISCARD_LABEL[discardReason]})`}
        </span>
      )}
    </span>
  );
}
