import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import { STUDENT_COLUMNS } from "../domain/student-row";
import { MAX_ROWS, plainCell, readStudentsXlsx, unzippedSize, writeWorkbook } from "./xlsx";

const file = async (rows: ExcelJS.CellValue[][], name = "Alumnos", before?: string) => {
  const workbook = new ExcelJS.Workbook();
  if (before) workbook.addWorksheet(before).addRow(["otra cosa"]);
  workbook.addWorksheet(name).addRows(rows);
  return Buffer.from(await workbook.xlsx.writeBuffer());
};
const HEADERS = [...STUDENT_COLUMNS];
const ana = [null, "Ana Rojas", "ana@correo.cl", "No", null, 4, "Liceo 7"];

describe("plainCell", () => {
  it.each<[string, ExcelJS.CellValue, unknown]>([
    ["texto", "Ana", "Ana"],
    ["número", 4, 4],
    ["casilla", true, true],
    ["vacía", null, null],
    ["correo convertido en enlace", { text: "a@b.cl", hyperlink: "mailto:a@b.cl" }, "a@b.cl"],
    ["texto con formato", { richText: [{ text: "Ana " }, { text: "Rojas" }] }, "Ana Rojas"],
    ["fórmula", { formula: "A1", result: "Ana", date1904: false }, "Ana"],
    ["error", { error: "#N/A" }, null],
  ])("%s", (_name, value, expected) => {
    expect(plainCell(value)).toEqual(expected);
  });
});

describe("readStudentsXlsx", () => {
  it("lee la hoja Alumnos aunque no sea la primera, y conserva el número de fila", async () => {
    const bytes = await file([HEADERS, ana, [], ["", " "], [...ana]], "ALUMNOS", "Portada");
    const rows = await readStudentsXlsx(bytes);
    expect(rows.map((r) => r.rowNumber)).toEqual([2, 5]);
    expect(rows[0]!.row).toMatchObject({ Nombre: "Ana Rojas", Nivel: 4, ID: null });
  });

  it("acepta encabezados en otro orden, sin tildes ni mayúsculas, y sin la columna ID", async () => {
    const bytes = await file([
      ["MENOR DE EDAD ", "nombre", "Teléfono", "correo", "Correo  Apoderado", "nivel", "colegio"],
      ["Sí", "Leo", "123", null, "a@b.cl", null, null],
    ]);
    const [first] = await readStudentsXlsx(bytes);
    expect(first!.row).toEqual({
      "Menor de edad": "Sí",
      Nombre: "Leo",
      Correo: null,
      "Correo apoderado": "a@b.cl",
      Nivel: null,
      Colegio: null,
    });
  });

  it("explica qué está mal en el archivo", async () => {
    await expect(readStudentsXlsx(Buffer.from("nombre;correo"))).rejects.toThrow(".xlsx");
    await expect(readStudentsXlsx(Buffer.alloc(800_001))).rejects.toThrow("800 KB");
    await expect(readStudentsXlsx(await file([["Nombre", "Correo"], ["Ana"]]))).rejects.toThrow(
      "Faltan columnas en la fila 1: Menor de edad, Correo apoderado, Nivel, Colegio.",
    );
    await expect(readStudentsXlsx(await file([HEADERS]))).rejects.toThrow("no tiene alumnos");
    const many = Array.from({ length: MAX_ROWS + 1 }, () => ana);
    await expect(readStudentsXlsx(await file([HEADERS, ...many]))).rejects.toThrow("máximo es 500");
  });

  it("rechaza un zip que se infla demasiado, sin descomprimirlo", async () => {
    const bytes = await file([HEADERS, ana]);
    expect(unzippedSize(bytes)).toBeGreaterThan(bytes.length);
    const at = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    bytes.writeUInt32LE(2_000_000_000, at + 24);
    await expect(readStudentsXlsx(bytes)).rejects.toThrow("demasiado grande");
  });
});

describe("writeWorkbook", () => {
  it("escribe las pestañas, y un texto que parece fórmula queda como texto", async () => {
    const bytes = await writeWorkbook([
      { name: "Pagos", headers: ["Alumno", "Monto"], rows: [["=1+1", 45_000]] },
      { name: "Alumnos", headers: HEADERS, rows: [], choices: { "Menor de edad": ["Sí", "No"] } },
    ]);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes.buffer as unknown as ExcelJS.Buffer);
    const pagos = workbook.getWorksheet("Pagos")!;
    expect(pagos.getCell("A2").type).toBe(ExcelJS.ValueType.String);
    expect(pagos.getCell("A2").value).toBe("=1+1");
    expect(pagos.getCell("B2").value).toBe(45_000);
    const alumnos = workbook.getWorksheet("Alumnos")!;
    expect(alumnos.getCell("D2").dataValidation.formulae).toEqual(['"Sí,No"']);
  });

  it("la plantilla vacía se lee como vacía, no como 500 filas", async () => {
    const bytes = await writeWorkbook([
      { name: "Alumnos", headers: HEADERS, rows: [], choices: { "Menor de edad": ["Sí", "No"] } },
    ]);
    await expect(readStudentsXlsx(Buffer.from(bytes))).rejects.toThrow("no tiene alumnos");
  });
});
