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
  // TODO(tú): implementar. Lo que debe hacer:
  //  1. Validar amount (entero ≥ 0) y percentBp (entero, 0 a 10 000).
  //     Si no → throw new RangeError(...).
  //  2. discount = Math.floor(amount * percentBp / 10_000).
  //  3. net = amount − discount (no lo calcules por separado: así nunca se
  //     pierde ni se inventa un peso).
  void amount;
  void percentBp;
  throw new Error("applyDiscount: pendiente de implementar");
}
