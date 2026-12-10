import ExcelJS from "exceljs";

import type { CellValue } from "../domain/sheets";
import { STUDENT_COLUMNS, type StudentColumn } from "../domain/student-row";

/** El archivo no se puede leer como planilla de alumnos (el mensaje se muestra). */
export class XlsxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "XlsxError";
  }
}

/** Una server action recibe hasta 1 MB; 500 alumnos pesan unos 40 KB. */
export const MAX_FILE_BYTES = 800_000;
export const MAX_ROWS = 500;
/** Un .xlsx es un zip: 800 KB pueden esconder gigas. */
const MAX_UNZIPPED_BYTES = 30_000_000;

type Cell = string | number | boolean | null;
export type StudentFileRow = {
  /** Número de fila en Excel, para que la persona la encuentre. */
  rowNumber: number;
  row: Partial<Record<StudentColumn, Cell>>;
};

const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/**
 * Valor simple de una celda. Excel convierte los correos en enlaces, guarda el
 * texto con formato por trozos y las fórmulas con su resultado.
 */
export function plainCell(value: ExcelJS.CellValue | undefined): Cell {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value !== "object") return value;
  if ("richText" in value) return value.richText.map((part) => part.text).join("");
  if ("hyperlink" in value) return plainCell(value.text as ExcelJS.CellValue);
  if ("formula" in value || "sharedFormula" in value) return plainCell(value.result);
  return null; // celda con error (#N/A…)
}

/** Suma lo que dice pesar cada archivo del zip, sin descomprimirlo. */
export function unzippedSize(bytes: Buffer): number {
  const ENTRY = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
  let total = 0;
  for (let at = bytes.indexOf(ENTRY); at !== -1; at = bytes.indexOf(ENTRY, at + 46)) {
    if (at + 46 > bytes.length) break;
    total += bytes.readUInt32LE(at + 24);
  }
  return total;
}

/**
 * Lee los alumnos de un .xlsx: la hoja "Alumnos" o, si no hay, la primera. La
 * fila 1 son los encabezados, en cualquier orden. Las filas vacías se saltan.
 */
export async function readStudentsXlsx(bytes: Buffer): Promise<StudentFileRow[]> {
  if (bytes.length > MAX_FILE_BYTES) throw new XlsxError("El archivo pesa más de 800 KB.");
  if (unzippedSize(bytes) > MAX_UNZIPPED_BYTES) {
    throw new XlsxError("El archivo es demasiado grande por dentro.");
  }
  const workbook = new ExcelJS.Workbook();
  try {
    // Los tipos de exceljs piden el Buffer de un @types/node antiguo.
    await workbook.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  } catch {
    throw new XlsxError("No se pudo leer el archivo. Guárdalo como Libro de Excel (.xlsx).");
  }
  const sheet =
    workbook.worksheets.find((s) => normalize(s.name) === "alumnos") ?? workbook.worksheets[0];
  if (!sheet) throw new XlsxError("El archivo no tiene hojas.");

  const columns = new Map<StudentColumn, number>();
  sheet.getRow(1).eachCell((cell, index) => {
    const header = normalize(String(plainCell(cell.value) ?? ""));
    const column = STUDENT_COLUMNS.find((c) => normalize(c) === header);
    if (column && !columns.has(column)) columns.set(column, index);
  });
  // Se piden todas: si faltara "Nivel", importar les borraría el nivel a los que ya están.
  const missing = STUDENT_COLUMNS.filter((c) => c !== "ID" && !columns.has(c));
  if (missing.length > 0) {
    throw new XlsxError(
      `Faltan columnas en la fila 1: ${missing.join(", ")}. Usa la plantilla de Tiza.`,
    );
  }

  const rows: StudentFileRow[] = [];
  sheet.eachRow((excelRow, rowNumber) => {
    if (rowNumber === 1) return;
    const row: StudentFileRow["row"] = {};
    for (const [column, index] of columns) row[column] = plainCell(excelRow.getCell(index).value);
    const empty = Object.values(row).every((v) => v === null || String(v).trim() === "");
    if (!empty) rows.push({ rowNumber, row });
  });
  if (rows.length === 0) throw new XlsxError("El archivo no tiene alumnos.");
  if (rows.length > MAX_ROWS) {
    throw new XlsxError(`El archivo tiene ${rows.length} alumnos: el máximo es ${MAX_ROWS}.`);
  }
  return rows;
}

export type WorkbookTab = {
  name: string;
  headers: readonly string[];
  rows: readonly (readonly CellValue[])[];
  /** Encabezado → opciones de la lista desplegable. */
  choices?: Readonly<Record<string, readonly string[]>>;
};

/**
 * Arma un .xlsx. Los textos se guardan como texto: aunque alguien se llame
 * "=1+1", Excel no lo ejecuta.
 */
export async function writeWorkbook(
  tabs: readonly WorkbookTab[],
): Promise<Uint8Array<ArrayBuffer>> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Tiza";
  for (const tab of tabs) {
    const sheet = workbook.addWorksheet(tab.name, { views: [{ state: "frozen", ySplit: 1 }] });
    sheet.addRow([...tab.headers]).font = { bold: true };
    for (const row of tab.rows) sheet.addRow([...row]);
    tab.headers.forEach((header, i) => {
      const column = sheet.getColumn(i + 1);
      const longest = Math.max(
        header.length,
        ...tab.rows.slice(0, 200).map((r) => String(r[i] ?? "").length),
      );
      column.width = Math.min(longest + 2, 40);
      if (tab.rows.some((r) => typeof r[i] === "number")) column.numFmt = "#,##0";
      const options = tab.choices?.[header];
      if (options) {
        for (let r = 2; r <= MAX_ROWS + 1; r++) {
          sheet.getCell(r, i + 1).dataValidation = {
            type: "list",
            allowBlank: true,
            formulae: [`"${options.join(",")}"`],
          };
        }
      }
    });
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: tab.headers.length } };
  }
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
