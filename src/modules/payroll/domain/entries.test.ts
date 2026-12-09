import { describe, expect, it } from "vitest";

import { assertBalanced } from "@/modules/billing/domain/journal";

import { approvalLines, paymentLines } from "./entries";

const T = "profe-1";

describe("approvalLines", () => {
  it("gasto al debe; líquido y retención al haber; cuadra", () => {
    const lines = approvalLines(T, { gross: 502500, withholding: 76631, net: 425869 });
    expect(lines).toEqual([
      { account: "expense:teachers", debit: 502500, credit: 0 },
      { account: "payable:teacher:profe-1", debit: 0, credit: 425869 },
      { account: "withholding:payable", debit: 0, credit: 76631 },
    ]);
    expect(() => assertBalanced(lines)).not.toThrow();
  });

  it("sin retención omite esa línea", () => {
    const lines = approvalLines(T, { gross: 1000, withholding: 0, net: 1000 });
    expect(lines.map((l) => l.account)).toEqual(["expense:teachers", "payable:teacher:profe-1"]);
    expect(() => assertBalanced(lines)).not.toThrow();
  });

  it("bruto 0 no genera asiento", () => {
    expect(approvalLines(T, { gross: 0, withholding: 0, net: 0 })).toEqual([]);
  });

  it("rechaza totales que no cuadran o no son enteros", () => {
    expect(() => approvalLines(T, { gross: 100, withholding: 10, net: 80 })).toThrow(RangeError);
    expect(() => approvalLines(T, { gross: 100.5, withholding: 0, net: 100.5 })).toThrow(
      RangeError,
    );
    expect(() => approvalLines(T, { gross: -10, withholding: 0, net: -10 })).toThrow(RangeError);
  });
});

describe("paymentLines", () => {
  it("cancela la cuenta por pagar contra el banco", () => {
    const lines = paymentLines(T, 425869);
    expect(lines).toEqual([
      { account: "payable:teacher:profe-1", debit: 425869, credit: 0 },
      { account: "cash:bank", debit: 0, credit: 425869 },
    ]);
    expect(() => assertBalanced(lines)).not.toThrow();
  });

  it("líquido 0 no genera asiento", () => {
    expect(paymentLines(T, 0)).toEqual([]);
  });

  it("rechaza montos negativos o con decimales", () => {
    expect(() => paymentLines(T, -1)).toThrow(RangeError);
    expect(() => paymentLines(T, 10.5)).toThrow(RangeError);
  });
});
