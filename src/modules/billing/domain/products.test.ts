import { describe, expect, it } from "vitest";

import { ACCOUNTS, receivable } from "./accounts";
import { assertBalanced } from "./journal";
import { packageExpiresOn, saleLines, singleClassPrice } from "./products";

describe("singleClassPrice", () => {
  it("60 minutos cuesta el precio del plan", () => {
    expect(singleClassPrice(22000, 60)).toBe(22000);
  });

  it("90 minutos es proporcional", () => {
    expect(singleClassPrice(22000, 90)).toBe(33000);
  });

  it("redondea hacia abajo", () => {
    expect(singleClassPrice(22001, 90)).toBe(33001);
    expect(singleClassPrice(10000, 45)).toBe(7500);
    expect(singleClassPrice(9999, 50)).toBe(8332);
  });

  it("rechaza valores inválidos", () => {
    expect(() => singleClassPrice(-1, 60)).toThrow(RangeError);
    expect(() => singleClassPrice(22000, 0)).toThrow(RangeError);
    expect(() => singleClassPrice(22000.5, 60)).toThrow(RangeError);
  });
});

describe("packageExpiresOn", () => {
  it("suma los días de vigencia", () => {
    expect(packageExpiresOn("2026-12-08", 90)).toBe("2027-03-08");
  });

  it("cruza meses y años bisiestos", () => {
    expect(packageExpiresOn("2028-02-01", 30)).toBe("2028-03-02");
  });

  it("rechaza vigencias inválidas", () => {
    expect(() => packageExpiresOn("2026-12-08", 0)).toThrow(RangeError);
  });
});

describe("saleLines", () => {
  it("el alumno queda debiendo y el asiento cuadra", () => {
    const lines = saleLines("ana", 160000, ACCOUNTS.packages);
    expect(lines).toEqual([
      { account: receivable("ana"), debit: 160000, credit: 0 },
      { account: ACCOUNTS.packages, debit: 0, credit: 160000 },
    ]);
    expect(() => assertBalanced(lines)).not.toThrow();
  });
});
