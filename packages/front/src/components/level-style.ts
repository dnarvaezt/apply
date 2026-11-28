import type { MatchLevel } from "@apply/shared";
import type { BadgeProps } from "@/components/reui/badge";

/** Variante de la insignia de cada nivel de match, igual en la vacante y en el CV. */
export const LEVEL_VARIANT: Record<MatchLevel, BadgeProps["variant"]> = {
  fuerte: "success-light",
  parcial: "warning-light",
  débil: "destructive-light",
};
