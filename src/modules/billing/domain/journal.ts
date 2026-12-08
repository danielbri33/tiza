/** Una línea de asiento: debe o haber (no ambos), en CLP enteros. */
export type JournalLineInput = { account: string; debit: number; credit: number };

/** Asiento inválido: no cuadra, tiene líneas vacías o montos que no son enteros. */
export class InvalidEntryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidEntryError";
  }
}

/**
 * Revisa un asiento antes de guardarlo. La base de datos tiene la misma regla
 * (trigger diferido), pero así el error llega antes y con un mensaje claro.
 * - Al menos 2 líneas.
 * - Cada línea: montos enteros ≥ 0, exactamente uno de los dos lados > 0.
 * - Debe total = haber total.
 */
export function assertBalanced(lines: readonly JournalLineInput[]): void {
  if (lines.length < 2) {
    throw new InvalidEntryError("Un asiento necesita al menos 2 líneas.");
  }
  let debit = 0;
  let credit = 0;
  for (const [i, line] of lines.entries()) {
    if (!line.account.trim()) {
      throw new InvalidEntryError(`La línea ${i + 1} no tiene cuenta.`);
    }
    if (!Number.isSafeInteger(line.debit) || !Number.isSafeInteger(line.credit)) {
      throw new InvalidEntryError(`La línea ${i + 1} tiene montos que no son pesos enteros.`);
    }
    if (line.debit < 0 || line.credit < 0) {
      throw new InvalidEntryError(`La línea ${i + 1} tiene montos negativos.`);
    }
    if (line.debit > 0 === line.credit > 0) {
      throw new InvalidEntryError(
        `La línea ${i + 1} debe tener debe o haber, no ambos ni ninguno.`,
      );
    }
    debit += line.debit;
    credit += line.credit;
  }
  if (debit !== credit) {
    throw new InvalidEntryError(`El asiento no suma cero (debe ${debit}, haber ${credit}).`);
  }
}

/** Las líneas que anulan un asiento: cada debe pasa a haber y viceversa. */
export function reversalLines(lines: readonly JournalLineInput[]): JournalLineInput[] {
  return lines.map((l) => ({ account: l.account, debit: l.credit, credit: l.debit }));
}
