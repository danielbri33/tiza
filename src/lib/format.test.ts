import { describe, expect, it } from "vitest";

import {
  formatCLP,
  formatDateCL,
  formatDateTimeCL,
  formatTimeCL,
  formatWeekdayCL,
  localDateKey,
} from "./format";

describe("formatCLP", () => {
  it("usa punto como separador de miles y sin decimales", () => {
    expect(formatCLP(15000)).toBe("$15.000");
  });

  it("formatea cero", () => {
    expect(formatCLP(0)).toBe("$0");
  });

  it("formatea montos negativos como lo hace es-CL", () => {
    expect(formatCLP(-2500)).toBe("$-2.500");
  });

  it("rechaza montos con decimales", () => {
    expect(() => formatCLP(1500.5)).toThrow(RangeError);
  });
});

describe("formatDateCL / formatDateTimeCL", () => {
  it("muestra la fecha de Santiago, no la de UTC", () => {
    // 02:30 UTC del 15 = 23:30 del 14 en Santiago (verano, UTC-3).
    const date = new Date("2026-12-15T02:30:00Z");
    expect(formatDateCL(date)).toBe("14 dic 2026");
    expect(formatDateTimeCL(date)).toBe("14 dic 2026, 23:30");
  });

  it("respeta el horario de invierno (UTC-4)", () => {
    expect(formatDateTimeCL(new Date("2026-07-01T16:00:00Z"))).toBe("1 jul 2026, 12:00");
  });
});

describe("formatTimeCL / formatWeekdayCL / localDateKey", () => {
  const date = new Date("2026-12-15T02:30:00Z"); // 14 dic 23:30 en Chile
  it("usan la fecha y hora de Chile", () => {
    expect(formatTimeCL(date)).toBe("23:30");
    expect(formatWeekdayCL(date)).toBe("lunes 14 de diciembre");
    expect(localDateKey(date)).toBe("2026-12-14");
  });
});
