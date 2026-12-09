import type { JournalLineInput } from "./journal";

/**
 * Saldo de una cuenta a partir de las líneas del ledger (sección 5 de la SPEC).
 *
 * El saldo es la suma de (debe − haber) de las líneas de ESA cuenta; las de
 * otras cuentas se ignoran. Para `receivable:{alumno}`, positivo = debe plata
 * y negativo = tiene saldo a favor.
 *
 * @param lines   líneas de uno o varios asientos (pueden traer otras cuentas)
 * @param account la cuenta a sumar, ej. "receivable:{id}"
 * @returns el saldo en CLP enteros
 */
export function balanceOf(lines: readonly JournalLineInput[], account: string): number {
  let total = 0;
  for (const line of lines) {
    if (line.account !== account) continue; // otra cuenta: no cuenta
    total += line.debit - line.credit;
  }
  return total;
}
