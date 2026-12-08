/**
 * Código SQLSTATE de Postgres dentro de un error de Prisma (driver adapter).
 * Ej.: 23P01 = viola EXCLUDE, 23514 = viola CHECK, 42501 = sin permiso.
 */
export function pgCode(error: unknown): string | undefined {
  // Prisma envuelve el error de Postgres en uno propio (code "P2xxx"); el
  // SQLSTATE real viaja anidado como `originalCode`.
  const seen = new Set<unknown>();
  const visit = (value: unknown): string | undefined => {
    if (value === null || typeof value !== "object" || seen.has(value)) return undefined;
    seen.add(value);
    const record = value as Record<string, unknown>;
    if (typeof record.originalCode === "string") return record.originalCode;
    for (const key of [...Object.keys(record), "cause"]) {
      const found = visit(record[key]);
      if (found) return found;
    }
    return undefined;
  };
  return visit(error);
}

/** ¿El error es la restricción EXCLUDE (dos reservas del mismo profe que se pisan)? */
export const isExclusionViolation = (error: unknown) => pgCode(error) === "23P01";

/** ¿El error es una restricción UNIQUE (ej. un webhook o un reverso repetido)? */
export const isUniqueViolation = (error: unknown) => pgCode(error) === "23505";
