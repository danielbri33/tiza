/** Tasa de retención de boletas de honorarios de un año (tabla `withholding_rates`). */
export type WithholdingRate = { year: number; rateBp: number };

/**
 * Retención de la boleta de honorarios del profe (sección 4 de la SPEC).
 *
 *   gross × rateBp ÷ 10000, redondeado hacia abajo.
 *
 * - Usa la tasa del año `year` (el año del período liquidado).
 * - @throws RangeError si no hay tasa para ese año, si `gross` no es un entero ≥ 0
 *   o si la tasa no es un entero entre 0 y 10000 puntos base.
 *
 * @param gross bruto de la liquidación, CLP enteros
 * @param year  año del período, p. ej. 2026
 * @param rates tasas por año, en cualquier orden
 */
export function withholdingFor(
  gross: number,
  year: number,
  rates: readonly WithholdingRate[],
): number {
  const rate = rates.find((r) => r.year === year);
  if (!rate) throw new RangeError(`No hay tasa de retención para ${year}.`);
  return withholdingAt(gross, rate.rateBp);
}

/**
 * gross × rateBp ÷ 10000, redondeado hacia abajo.
 * @throws RangeError si gross no es un entero ≥ 0 o rateBp no es un entero entre 0 y 10000.
 */
export function withholdingAt(gross: number, rateBp: number): number {
  if (!Number.isInteger(gross) || gross < 0) {
    throw new RangeError("El bruto debe ser un entero ≥ 0.");
  }
  if (!Number.isInteger(rateBp) || rateBp < 0 || rateBp > 10000) {
    throw new RangeError("La tasa debe ser un entero entre 0 y 10000 puntos base.");
  }
  // Multiplicar primero: 502500 × 1525 es un entero exacto; dividir al final.
  return Math.floor((gross * rateBp) / 10000);
}
