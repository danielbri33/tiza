/**
 * Cuentas del libro de doble partida (sección 5 de la SPEC).
 *
 * Convención de signo: el saldo de una cuenta es debe − haber.
 * - `receivable:{alumno}` positivo = el alumno debe; negativo = tiene saldo a favor.
 * - Las cuentas de ingreso (`revenue:*`) quedan negativas: así funciona la doble partida.
 */
export const ACCOUNTS = {
  tuition: "revenue:tuition",
  packages: "revenue:packages",
  discounts: "contra_revenue:discounts",
  mercadopago: "cash:mercadopago",
  bank: "cash:bank",
  withholding: "withholding:payable",
  /** Gasto en honorarios de profes (debe al aprobar una liquidación). */
  teacherExpense: "expense:teachers",
} as const;

export function receivable(studentId: string): string {
  return `receivable:${studentId}`;
}

export function payableTeacher(teacherId: string): string {
  return `payable:teacher:${teacherId}`;
}
