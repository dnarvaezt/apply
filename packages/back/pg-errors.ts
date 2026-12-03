const PG_UNIQUE_VIOLATION = "23505";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Devuelve `true` si el error (o alguno en su cadena `.cause`) es una violación de unicidad de
 * PostgreSQL (`23505`). Si se indica `constraint`, exige coincidencia con `constraint_name`
 * (postgres.js) o `constraint`.
 */
export function isPgUniqueViolation(err: unknown, constraint?: string): boolean {
  const seen = new Set<object>();
  let current: unknown = err;
  while (isRecord(current) && !seen.has(current)) {
    seen.add(current);
    if (current.code === PG_UNIQUE_VIOLATION) {
      if (constraint === undefined) return true;
      const name = current.constraint_name ?? current.constraint;
      return name === constraint;
    }
    current = current.cause;
  }
  return false;
}
