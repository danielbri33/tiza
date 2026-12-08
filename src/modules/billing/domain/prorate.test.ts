import { describe, expect, it } from "vitest";

import { prorate } from "./prorate";

describe("prorate", () => {
  it("con el mes completo cobra el precio entero", () => {
    expect(prorate(85000, 9, 9)).toBe(85000);
  });

  it("con la mitad de las clases cobra la mitad", () => {
    expect(prorate(85000, 8, 4)).toBe(42500);
  });

  it("redondea hacia abajo", () => {
    // 85000 × 7 / 9 = 66111,11…
    expect(prorate(85000, 9, 7)).toBe(66111);
    // 1.000.000 / 3 = 333333,33…
    expect(prorate(1_000_000, 3, 1)).toBe(333333);
  });

  it("multiplica antes de dividir (sin error de decimales)", () => {
    // 100 / 3 × 3 con decimales da 99,999…; bien hecho da 100.
    expect(prorate(100, 3, 3)).toBe(100);
  });

  it("sin clases restantes no cobra", () => {
    expect(prorate(85000, 9, 0)).toBe(0);
  });

  it("un mes sin clases (todo feriado) no cobra ni divide por cero", () => {
    expect(prorate(85000, 0, 0)).toBe(0);
  });

  it("precio 0 da 0", () => {
    expect(prorate(0, 9, 5)).toBe(0);
  });

  it("rechaza más clases restantes que las del mes", () => {
    expect(() => prorate(85000, 8, 9)).toThrow(RangeError);
  });

  it("rechaza negativos", () => {
    expect(() => prorate(-85000, 9, 5)).toThrow(RangeError);
    expect(() => prorate(85000, -1, 0)).toThrow(RangeError);
    expect(() => prorate(85000, 9, -1)).toThrow(RangeError);
  });

  it("rechaza decimales", () => {
    expect(() => prorate(85000.5, 9, 5)).toThrow(RangeError);
    expect(() => prorate(85000, 8.5, 5)).toThrow(RangeError);
    expect(() => prorate(85000, 9, 4.5)).toThrow(RangeError);
  });
});
