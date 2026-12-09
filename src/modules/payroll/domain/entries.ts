import { ACCOUNTS, payableTeacher } from "@/modules/billing/domain/accounts";
import type { JournalLineInput } from "@/modules/billing/domain/journal";

export type RunTotals = { gross: number; withholding: number; net: number };

/**
 * Asiento al aprobar una liquidación (sección 5 de la SPEC):
 *
 *   debe  expense:teachers           bruto
 *   haber payable:teacher:{profe}    líquido
 *   haber withholding:payable        retención
 *
 * Omite las líneas en 0 (un asiento no admite líneas vacías). Si el bruto es 0
 * no hay asiento: devuelve [].
 * @throws RangeError si los montos no son enteros ≥ 0 o bruto ≠ líquido + retención.
 */
export function approvalLines(teacherId: string, totals: RunTotals): JournalLineInput[] {
  const { gross, withholding, net } = totals;
  if (![gross, withholding, net].every((n) => Number.isInteger(n) && n >= 0)) {
    throw new RangeError("Los montos de la liquidación deben ser enteros ≥ 0.");
  }
  if (gross !== net + withholding) {
    throw new RangeError("El bruto debe ser igual al líquido más la retención.");
  }
  if (gross === 0) return [];
  const lines: JournalLineInput[] = [{ account: ACCOUNTS.teacherExpense, debit: gross, credit: 0 }];
  if (net > 0) lines.push({ account: payableTeacher(teacherId), debit: 0, credit: net });
  if (withholding > 0) lines.push({ account: ACCOUNTS.withholding, debit: 0, credit: withholding });
  return lines;
}

/**
 * Asiento al marcarla pagada: se cancela la cuenta por pagar al profe.
 *
 *   debe  payable:teacher:{profe}    líquido
 *   haber cash:bank                  líquido
 *
 * Si el líquido es 0 no hay asiento: devuelve [].
 */
export function paymentLines(teacherId: string, net: number): JournalLineInput[] {
  if (!Number.isInteger(net) || net < 0) {
    throw new RangeError("El líquido debe ser un entero ≥ 0.");
  }
  if (net === 0) return [];
  return [
    { account: payableTeacher(teacherId), debit: net, credit: 0 },
    { account: ACCOUNTS.bank, debit: 0, credit: net },
  ];
}
