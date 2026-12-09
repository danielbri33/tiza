import { describe, expect, it } from "vitest";

import { effectiveStatus, formatGrade, isLate, parseGrade } from "./grades";

describe("parseGrade", () => {
  it("acepta coma, punto o entero", () => {
    expect(parseGrade("5,5")).toBe(55);
    expect(parseGrade("5.5")).toBe(55);
    expect(parseGrade("5")).toBe(50);
    expect(parseGrade(" 7,0 ")).toBe(70);
  });

  it("acepta los extremos 1,0 y 7,0", () => {
    expect(parseGrade("1,0")).toBe(10);
    expect(parseGrade("1")).toBe(10);
    expect(parseGrade("7")).toBe(70);
  });

  it("rechaza notas fuera de rango", () => {
    for (const text of ["0,9", "0", "7,1", "8", "10"]) expect(parseGrade(text)).toBeNull();
  });

  it("rechaza más de un decimal y textos raros", () => {
    for (const text of ["5,55", "5,", ",5", "cinco", "", "-5", "5 5", "5,5,5"]) {
      expect(parseGrade(text)).toBeNull();
    }
  });
});

describe("formatGrade", () => {
  it("muestra siempre un decimal con coma", () => {
    expect(formatGrade(55)).toBe("5,5");
    expect(formatGrade(70)).toBe("7,0");
    expect(formatGrade(10)).toBe("1,0");
  });
});

describe("effectiveStatus", () => {
  it("una pendiente vencida se ve como no entregada", () => {
    expect(effectiveStatus("pending", "2026-12-08", "2026-12-09")).toBe("missing");
  });

  it("el mismo día de entrega todavía está pendiente", () => {
    expect(effectiveStatus("pending", "2026-12-09", "2026-12-09")).toBe("pending");
  });

  it("no cambia las entregadas ni las calificadas", () => {
    expect(effectiveStatus("submitted", "2026-12-01", "2026-12-09")).toBe("submitted");
    expect(effectiveStatus("graded", "2026-12-01", "2026-12-09")).toBe("graded");
  });
});

describe("isLate", () => {
  it("atrasada solo si se entregó después del día de entrega", () => {
    expect(isLate("2026-12-10", "2026-12-09")).toBe(true);
    expect(isLate("2026-12-09", "2026-12-09")).toBe(false);
    expect(isLate(null, "2026-12-09")).toBe(false);
  });
});
