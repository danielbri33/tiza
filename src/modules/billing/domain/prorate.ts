/**
 * Cobro proporcional cuando el alumno entra a mitad de mes (sección 5 de la
 * SPEC): se cobra solo por las clases que le quedan.
 *
 *   price × remainingLessons ÷ lessonsInMonth, redondeado hacia abajo.
 *
 * - Si al mes no le quedan clases (o no tiene ninguna), el cobro es 0.
 * - @throws RangeError si algún valor no es un entero ≥ 0, o si
 *   remainingLessons > lessonsInMonth.
 *
 * @param price            precio del plan mensual, CLP enteros
 * @param lessonsInMonth   clases que tiene el grupo en el mes completo
 * @param remainingLessons clases que quedan desde que el alumno entra
 */
export function prorate(price: number, lessonsInMonth: number, remainingLessons: number): number {
  // TODO(tú): implementar. Lo que debe hacer:
  //  1. Validar: los tres son enteros (Number.isInteger) y ≥ 0, y
  //     remainingLessons ≤ lessonsInMonth. Si no → throw new RangeError(...).
  //  2. Si lessonsInMonth es 0 → 0 (ojo: no dividas por cero).
  //  3. Multiplica ANTES de dividir y redondea hacia abajo con Math.floor.
  //     ¿Por qué multiplicar primero? Prueba a mano 85000 / 9 * 7.
  void price;
  void lessonsInMonth;
  void remainingLessons;
  throw new Error("prorate: pendiente de implementar");
}
