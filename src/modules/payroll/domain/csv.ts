/** Una fila del CSV del mes: una liquidación. */
export type PayrollCsvRow = {
  teacherName: string;
  teacherRut: string | null;
  period: string;
  status: string;
  lessons: number;
  gross: number | null;
  withholdingRateBp: number;
  withholding: number | null;
  net: number | null;
};

const HEADER = [
  "Profe",
  "RUT",
  "Mes",
  "Estado",
  "Clases",
  "Bruto",
  "Tasa retención (%)",
  "Retención",
  "Líquido",
];

/** Byte Order Mark: así Excel abre el archivo como UTF-8 (tildes y ñ bien). */
export const UTF8_BOM = "﻿";

/**
 * Una celda segura:
 * - Entre comillas si trae `;`, comillas o saltos de línea (las comillas se duplican).
 * - Si parte con = + - @ (o tab / retorno), se antepone ' para que Excel no la
 *   ejecute como fórmula (inyección de CSV).
 */
export function csvCell(value: string | number | null): string {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  let text = value;
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[;"\n\r]/.test(text)) text = `"${text.replaceAll('"', '""')}"`;
  return text;
}

/** 1525 → "15,25" (coma decimal, como lo espera Excel en Chile). */
function rateText(bp: number): string {
  const whole = Math.floor(bp / 100);
  const cents = String(bp % 100).padStart(2, "0");
  return `${whole},${cents}`;
}

/**
 * CSV de las liquidaciones de un mes, separado por `;` (Excel en español usa la
 * coma como decimal). Montos en CLP enteros sin separador de miles. Termina en
 * salto de línea; sin BOM (agrégalo al descargar).
 */
export function payrollCsv(rows: readonly PayrollCsvRow[]): string {
  const lines = [HEADER.map(csvCell).join(";")];
  for (const r of rows) {
    lines.push(
      [
        r.teacherName,
        r.teacherRut,
        r.period,
        r.status,
        r.lessons,
        r.gross,
        rateText(r.withholdingRateBp),
        r.withholding,
        r.net,
      ]
        .map(csvCell)
        .join(";"),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}
