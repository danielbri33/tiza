import { describe, expect, it } from "vitest";

import { STUDENTS_TAB_HEADERS } from "./sheets";
import { validateStudentRow } from "./student-row";
import {
  compareVersions,
  errorStatus,
  findStudentRow,
  signSheetRequest,
  studentFingerprint,
  studentRow,
  verifySheetRequest,
} from "./student-sync";

const NOW = new Date("2030-01-15T15:00:00Z");
const at = (ms: number) => String(NOW.getTime() + ms);
const body = '{"hola":"ñandú"}';

describe("verifySheetRequest", () => {
  const signed = (timestamp: string) => ({
    secret: "clave",
    timestamp,
    signature: signSheetRequest("clave", timestamp, body),
    body,
    now: NOW,
  });

  it("acepta lo que firmó el script hace menos de 5 minutos", () => {
    expect(verifySheetRequest(signed(at(0)))).toBe(true);
    expect(verifySheetRequest(signed(at(-5 * 60_000)))).toBe(true);
  });

  it.each([
    ["vencida", signed(at(-5 * 60_000 - 1))],
    ["del futuro", signed(at(5 * 60_000 + 1))],
    ["otra clave", { ...signed(at(0)), secret: "otra" }],
    ["cuerpo cambiado", { ...signed(at(0)), body: `${body} ` }],
    ["hora cambiada", { ...signed(at(0)), timestamp: at(1) }],
    ["sin firma", { ...signed(at(0)), signature: null }],
    ["sin hora", { ...signed(at(0)), timestamp: null }],
    ["hora que no es un número", signed("ayer")],
  ])("rechaza: %s", (_name, input) => {
    expect(verifySheetRequest(input)).toBe(false);
  });
});

describe("compareVersions", () => {
  const ana = { name: "Ana", level: "4° medio", school: null };
  const changed = { ...ana, level: "3° medio" };

  it("la misma fila es un eco, aunque no se haya sincronizado antes", () => {
    expect(compareVersions(ana, { ...ana }, null)).toBe("echo");
    expect(compareVersions(ana, { ...ana }, studentFingerprint(changed))).toBe("echo");
  });

  it("un cambio sobre lo último visto es normal", () => {
    expect(compareVersions(ana, changed, studentFingerprint(ana))).toBe("update");
    expect(compareVersions(ana, changed, null)).toBe("update");
  });

  it("si la app cambió sin que la planilla lo viera, es un conflicto", () => {
    const inApp = { ...ana, school: "Liceo 7" };
    expect(compareVersions(inApp, changed, studentFingerprint(ana))).toBe("conflict");
  });

  it("la huella no confunde columnas", () => {
    expect(studentFingerprint({ name: "A", level: "x", school: null })).not.toBe(
      studentFingerprint({ name: "A", level: null, school: "x" }),
    );
  });
});

describe("filas", () => {
  const student = {
    id: "65c2c269-0942-57cd-966a-fcc647dc911a",
    name: "Ana Rojas",
    email: null,
    isMinor: true,
    guardianEmail: "carolina@correo.cl",
    level: null,
    school: "Liceo 7",
  };

  it("lo que escribe la app vuelve a pasar la validación, igual", () => {
    const values = studentRow(student);
    const row = Object.fromEntries(STUDENTS_TAB_HEADERS.map((h, i) => [h, values[i]]));
    expect(validateStudentRow(row)).toEqual({ ok: true, data: student });
    expect(row["Estado"]).toBe("✅ Al día");
  });

  it("busca la fila por ID donde esté ahora", () => {
    const rows = [["otro"], [], [student.id.toUpperCase(), "Ana"]];
    expect(findStudentRow(rows, ["x", student.id])).toBe(4);
    expect(findStudentRow(rows, ["x"])).toBeNull();
    // Sin ID, por el correo (columna C); el ID manda si están los dos.
    const typed = [["", "Ana", " Ana@Correo.cl "], [student.id]];
    expect(findStudentRow(typed, ["x"], "ana@correo.cl")).toBe(2);
    expect(findStudentRow(typed, [student.id], "ana@correo.cl")).toBe(3);
  });

  it("Estado junta todos los errores", () => {
    expect(
      errorStatus([
        { column: "Nombre", message: "Falta el nombre." },
        { column: "Menor de edad", message: "Escribe Sí o No." },
      ]),
    ).toBe("❌ Falta el nombre. Escribe Sí o No.");
  });
});
