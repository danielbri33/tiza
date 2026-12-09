/** Resultado de un descuento: cuánto se descuenta y cuánto queda por cobrar. */
export type DiscountResult = { discount: number; net: number };

/**
 * Aplica un descuento en puntos base (sección 5 de la SPEC: 1525 = 15,25 %).
 *
 * - discount = amount × percentBp ÷ 10 000, redondeado hacia abajo.
 * - net = amount − discount. Siempre se cumple discount + net = amount.
 * - @throws RangeError si amount no es un entero ≥ 0, o si percentBp no es un
 *   entero entre 0 y 10 000.
 *
 * @param amount    monto en CLP enteros
 * @param percentBp porcentaje en puntos base (10 000 = 100 %)
 */
export function applyDiscount(amount: number, percentBp: number): DiscountResult {
  const isCount = (n: number) => Number.isInteger(n) && n >= 0;
  if (!isCount(amount)) {
    throw new RangeError(`El monto debe ser un entero ≥ 0 (recibido: ${amount}).`);
  }
  if (!isCount(percentBp) || percentBp > 10_000) {
    throw new RangeError(
      `El descuento debe ser un entero entre 0 y 10.000 (recibido: ${percentBp}).`,
    );
  }
  const discount = Math.floor((amount * percentBp) / 10_000);
  // El neto se saca restando: descuento + neto siempre da el monto exacto.
  return { discount, net: amount - discount };
}
