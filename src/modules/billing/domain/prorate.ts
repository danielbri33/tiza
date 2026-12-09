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
  const isCount = (n: number) => Number.isInteger(n) && n >= 0;
  if (!isCount(price) || !isCount(lessonsInMonth) || !isCount(remainingLessons)) {
    throw new RangeError("El precio y las clases deben ser enteros ≥ 0.");
  }
  if (remainingLessons > lessonsInMonth) {
    throw new RangeError("No pueden quedar más clases que las del mes.");
  }
  if (lessonsInMonth === 0) return 0; // mes sin clases: no se cobra ni se divide por cero
  // Multiplicar primero: 85000 * 7 / 9 es exacto hasta el redondeo final;
  // 85000 / 9 * 7 arrastra decimales.
  return Math.floor((price * remainingLessons) / lessonsInMonth);
}
