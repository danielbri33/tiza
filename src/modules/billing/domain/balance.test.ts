import { describe, expect, it } from "vitest";

import { ACCOUNTS, receivable } from "./accounts";
import { balanceOf } from "./balance";

const ana = receivable("ana");
const beto = receivable("beto");

/** Cargo de noviembre con 10 % de descuento, y el cargo de otro alumno. */
const lines = [
  { account: ana, debit: 85000, credit: 0 },
  { account: ACCOUNTS.tuition, debit: 0, credit: 85000 },
  { account: ACCOUNTS.discounts, debit: 8500, credit: 0 },
  { account: ana, debit: 0, credit: 8500 },
  { account: beto, debit: 85000, credit: 0 },
  { account: ACCOUNTS.tuition, debit: 0, credit: 85000 },
];

describe("balanceOf", () => {
  it("sin líneas el saldo es 0", () => {
    expect(balanceOf([], ana)).toBe(0);
  });

  it("un cargo deja al alumno debiendo", () => {
    expect(balanceOf(lines.slice(0, 2), ana)).toBe(85000);
  });

  it("el saldo después de un descuento", () => {
    expect(balanceOf(lines, ana)).toBe(76500);
  });

  it("ignora las líneas de otras cuentas", () => {
    expect(balanceOf(lines, beto)).toBe(85000);
  });

  it("un pago completo deja el saldo en 0", () => {
    const paid = [
      ...lines,
      { account: ACCOUNTS.mercadopago, debit: 76500, credit: 0 },
      { account: ana, debit: 0, credit: 76500 },
    ];
    expect(balanceOf(paid, ana)).toBe(0);
  });

  it("un pago parcial deja la diferencia", () => {
    const partial = [
      ...lines,
      { account: ACCOUNTS.bank, debit: 50000, credit: 0 },
      { account: ana, debit: 0, credit: 50000 },
    ];
    expect(balanceOf(partial, ana)).toBe(26500);
  });

  it("si paga de más queda negativo (saldo a favor)", () => {
    const overpaid = [
      ...lines,
      { account: ACCOUNTS.bank, debit: 80000, credit: 0 },
      { account: ana, debit: 0, credit: 80000 },
    ];
    expect(balanceOf(overpaid, ana)).toBe(-3500);
  });

  it("una cuenta de ingresos queda negativa (debe − haber)", () => {
    expect(balanceOf(lines, ACCOUNTS.tuition)).toBe(-170000);
  });

  it("una cuenta que no aparece da 0", () => {
    expect(balanceOf(lines, receivable("nadie"))).toBe(0);
  });
});
