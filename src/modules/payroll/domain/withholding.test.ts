import { describe, expect, it } from "vitest";

import { withholdingFor } from "./withholding";

// Las tasas del seed (boletas de honorarios).
const rates = [
  { year: 2025, rateBp: 1450 },
  { year: 2026, rateBp: 1525 },
  { year: 2027, rateBp: 1600 },
  { year: 2028, rateBp: 1700 },
];

describe("withholdingFor", () => {
  it("usa la tasa del año pedido", () => {
    // 100.000 × 15,25 % = 15.250
    expect(withholdingFor(100_000, 2026, rates)).toBe(15250);
    // 100.000 × 16 % = 16.000
    expect(withholdingFor(100_000, 2027, rates)).toBe(16000);
  });

  it("coincide con la liquidación de noviembre del seed", () => {
    // 502.500 × 15,25 % = 76.631,25 → 76.631
    expect(withholdingFor(502_500, 2026, rates)).toBe(76631);
    expect(withholdingFor(168_000, 2026, rates)).toBe(25620);
  });

  it("redondea hacia abajo", () => {
    // 1 × 15,25 % = 0,1525 → 0
    expect(withholdingFor(1, 2026, rates)).toBe(0);
    // 999 × 14,5 % = 144,855 → 144
    expect(withholdingFor(999, 2025, rates)).toBe(144);
  });

  it("multiplica antes de dividir (sin error de decimales)", () => {
    // 10.000 × 17 % = 1.700 exacto
    expect(withholdingFor(10_000, 2028, rates)).toBe(1700);
  });

  it("bruto 0 da retención 0", () => {
    expect(withholdingFor(0, 2026, rates)).toBe(0);
  });

  it("no depende del orden de la lista de tasas", () => {
    expect(withholdingFor(100_000, 2026, [...rates].reverse())).toBe(15250);
  });

  it("falla si no hay tasa para ese año", () => {
    expect(() => withholdingFor(100_000, 2030, rates)).toThrow(RangeError);
    expect(() => withholdingFor(100_000, 2026, [])).toThrow(RangeError);
  });

  it("rechaza un bruto negativo o con decimales", () => {
    expect(() => withholdingFor(-1, 2026, rates)).toThrow(RangeError);
    expect(() => withholdingFor(100.5, 2026, rates)).toThrow(RangeError);
  });

  it("rechaza una tasa fuera de 0–10000 puntos base", () => {
    expect(() => withholdingFor(100, 2026, [{ year: 2026, rateBp: 10001 }])).toThrow(RangeError);
    expect(() => withholdingFor(100, 2026, [{ year: 2026, rateBp: -5 }])).toThrow(RangeError);
  });
});
