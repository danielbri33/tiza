import { describe, expect, it } from "vitest";

import { formatCLP } from "./format";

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
