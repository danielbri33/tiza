import { describe, expect, it } from "vitest";

import { csvCell, payrollCsv, type PayrollCsvRow } from "./csv";

const row: PayrollCsvRow = {
  teacherName: "Camila Rojas",
  teacherRut: "12.345.678-5",
  period: "2026-11",
  status: "Pagada",
  lessons: 25,
  gross: 502500,
  withholdingRateBp: 1525,
  withholding: 76631,
  net: 425869,
};

describe("csvCell", () => {
  it("deja igual el texto simple y los números", () => {
    expect(csvCell("Camila")).toBe("Camila");
    expect(csvCell(502500)).toBe("502500");
    expect(csvCell(-2500)).toBe("-2500");
  });

  it("vacío para null", () => {
    expect(csvCell(null)).toBe("");
  });

  it("entre comillas si trae separador, comillas o salto de línea", () => {
    expect(csvCell("Rojas; Camila")).toBe('"Rojas; Camila"');
    expect(csvCell('La "profe"')).toBe('"La ""profe"""');
    expect(csvCell("dos\nlíneas")).toBe('"dos\nlíneas"');
  });

  it("neutraliza fórmulas (inyección de CSV)", () => {
    expect(csvCell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(csvCell("+56 9 1234")).toBe("'+56 9 1234");
    expect(csvCell("-algo")).toBe("'-algo");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
  });
});

describe("payrollCsv", () => {
  it("encabezado y una fila por liquidación, con ; y CRLF", () => {
    expect(payrollCsv([row])).toBe(
      "Profe;RUT;Mes;Estado;Clases;Bruto;Tasa retención (%);Retención;Líquido\r\n" +
        "Camila Rojas;12.345.678-5;2026-11;Pagada;25;502500;15,25;76631;425869\r\n",
    );
  });

  it("sin RUT ni montos deja las celdas vacías", () => {
    const draft = { ...row, teacherRut: null, gross: null, withholding: null, net: null };
    expect(payrollCsv([draft]).split("\r\n")[1]).toBe("Camila Rojas;;2026-11;Pagada;25;;15,25;;");
  });

  it("tasas con decimales y enteras", () => {
    expect(payrollCsv([{ ...row, withholdingRateBp: 1700 }])).toContain(";17,00;");
    expect(payrollCsv([{ ...row, withholdingRateBp: 1450 }])).toContain(";14,50;");
    expect(payrollCsv([{ ...row, withholdingRateBp: 5 }])).toContain(";0,05;");
  });

  it("sin filas, solo el encabezado", () => {
    expect(payrollCsv([]).split("\r\n").filter(Boolean)).toHaveLength(1);
  });
});
