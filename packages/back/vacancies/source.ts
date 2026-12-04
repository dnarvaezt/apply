/** Origen que se guarda en `vacancies.source`: manual, imagen, URL o texto pegado. */
export function vacancySource(input: {
  manual?: boolean;
  fromImage?: boolean;
  sourceUrl: string | null;
}): "manual" | "image" | "url" | "text" {
  if (input.manual) return "manual";
  if (input.fromImage) return "image";
  return input.sourceUrl ? "url" : "text";
}
