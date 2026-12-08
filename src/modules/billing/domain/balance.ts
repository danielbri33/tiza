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
  // TODO(tú): implementar. Lo que debe hacer:
  //  1. Quedarse solo con las líneas cuya `account` es igual a `account`.
  //  2. Sumar (debit − credit) de cada una, partiendo de 0.
  //  Pista: filter + reduce, o un for...of con un acumulador.
  void lines;
  void account;
  throw new Error("balanceOf: pendiente de implementar");
}
