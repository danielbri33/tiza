import { describe, expect, it } from "vitest";

import { ACCOUNTS, receivable } from "./accounts";
import { assertBalanced, InvalidEntryError, reversalLines } from "./journal";

const alumno = receivable("a1");
const charge = [
  { account: alumno, debit: 85000, credit: 0 },
  { account: ACCOUNTS.tuition, debit: 0, credit: 85000 },
];

describe("assertBalanced", () => {
  it("acepta un asiento que cuadra", () => {
    expect(() => assertBalanced(charge)).not.toThrow();
  });

  it("acepta varias líneas por lado", () => {
    expect(() =>
      assertBalanced([
        ...charge,
        { account: ACCOUNTS.discounts, debit: 8500, credit: 0 },
        { account: alumno, debit: 0, credit: 8500 },
      ]),
    ).not.toThrow();
  });

  it("rechaza un asiento que no suma cero", () => {
    expect(() =>
      assertBalanced([
        { account: alumno, debit: 85000, credit: 0 },
        { account: ACCOUNTS.tuition, debit: 0, credit: 84999 },
      ]),
    ).toThrow(InvalidEntryError);
  });

  it("rechaza menos de 2 líneas", () => {
    expect(() => assertBalanced([])).toThrow(InvalidEntryError);
    expect(() => assertBalanced([charge[0]!])).toThrow(InvalidEntryError);
  });

  it("rechaza una línea con debe y haber, o sin ninguno", () => {
    expect(() =>
      assertBalanced([
        { account: alumno, debit: 100, credit: 100 },
        { account: ACCOUNTS.tuition, debit: 0, credit: 0 },
      ]),
    ).toThrow(InvalidEntryError);
  });

  it("rechaza decimales y negativos", () => {
    expect(() =>
      assertBalanced([
        { account: alumno, debit: 10.5, credit: 0 },
        { account: ACCOUNTS.tuition, debit: 0, credit: 10.5 },
      ]),
    ).toThrow(InvalidEntryError);
    expect(() =>
      assertBalanced([
        { account: alumno, debit: -100, credit: 0 },
        { account: ACCOUNTS.tuition, debit: 0, credit: -100 },
      ]),
    ).toThrow(InvalidEntryError);
  });

  it("rechaza una cuenta vacía", () => {
    expect(() =>
      assertBalanced([
        { account: " ", debit: 100, credit: 0 },
        { account: ACCOUNTS.tuition, debit: 0, credit: 100 },
      ]),
    ).toThrow(InvalidEntryError);
  });
});

describe("reversalLines", () => {
  it("da vuelta cada línea y el reverso también cuadra", () => {
    const reversed = reversalLines(charge);
    expect(reversed).toEqual([
      { account: alumno, debit: 0, credit: 85000 },
      { account: ACCOUNTS.tuition, debit: 85000, credit: 0 },
    ]);
    expect(() => assertBalanced(reversed)).not.toThrow();
  });
});
