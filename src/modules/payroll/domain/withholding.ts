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
  // TODO(tú):
  // 1. Valida que gross sea un entero ≥ 0.
  // 2. Busca en `rates` la tasa de `year`; si no está, lanza RangeError.
  // 3. Valida que la tasa sea un entero entre 0 y 10000.
  // 4. Multiplica antes de dividir y redondea hacia abajo (como en applyDiscount).
  void gross;
  void year;
  void rates;
  throw new Error("TODO(tú): withholdingFor");
}
