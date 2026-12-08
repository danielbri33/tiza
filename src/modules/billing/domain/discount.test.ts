import { describe, expect, it } from "vitest";

import { applyDiscount } from "./discount";

describe("applyDiscount", () => {
  it("10 % de 85.000", () => {
    expect(applyDiscount(85000, 1000)).toEqual({ discount: 8500, net: 76500 });
  });

  it("15,25 % redondea el descuento hacia abajo", () => {
    // 85000 × 15,25 % = 12962,5
    expect(applyDiscount(85000, 1525)).toEqual({ discount: 12962, net: 72038 });
  });

  it("redondea hacia abajo aunque falte poco para el siguiente peso", () => {
    // 999 × 33,33 % = 332,9667
    expect(applyDiscount(999, 3333)).toEqual({ discount: 332, net: 667 });
  });

  it("0 % no descuenta nada", () => {
    expect(applyDiscount(85000, 0)).toEqual({ discount: 0, net: 85000 });
  });

  it("100 % deja el monto en 0", () => {
    expect(applyDiscount(85000, 10000)).toEqual({ discount: 85000, net: 0 });
  });

  it("monto 0 da 0", () => {
    expect(applyDiscount(0, 1000)).toEqual({ discount: 0, net: 0 });
  });

  it("descuento + neto siempre suma el monto", () => {
    for (const amount of [1, 7, 999, 12345, 85000, 1_000_001]) {
      for (const bp of [1, 333, 1525, 3333, 6667, 9999]) {
        const { discount, net } = applyDiscount(amount, bp);
        expect(discount + net).toBe(amount);
        expect(Number.isInteger(discount)).toBe(true);
      }
    }
  });

  it("rechaza porcentajes fuera de 0 a 10.000", () => {
    expect(() => applyDiscount(85000, -1)).toThrow(RangeError);
    expect(() => applyDiscount(85000, 10001)).toThrow(RangeError);
  });

  it("rechaza decimales en el monto o el porcentaje", () => {
    expect(() => applyDiscount(85000.5, 1000)).toThrow(RangeError);
    expect(() => applyDiscount(85000, 15.25)).toThrow(RangeError);
  });

  it("rechaza montos negativos", () => {
    expect(() => applyDiscount(-100, 1000)).toThrow(RangeError);
  });
});
