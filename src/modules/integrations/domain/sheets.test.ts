import { describe, expect, it } from "vitest";

import {
  allocateRows,
  attendanceEntityId,
  attendanceRows,
  type LessonForSheet,
  lessonRow,
  parseSpreadsheetId,
  paymentRow,
  payrollRow,
  READ_ONLY_TABS,
  sheetTargetsForEvent,
} from "./sheets";

const SHEET_ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_xyz";
const L = "0b1c2d3e-4f50-4a6b-8c9d-0e1f2a3b4c5d";
const S1 = "1b1c2d3e-4f50-4a6b-8c9d-0e1f2a3b4c5d";
const S2 = "2b1c2d3e-4f50-4a6b-8c9d-0e1f2a3b4c5d";

describe("parseSpreadsheetId", () => {
  it("saca el id de un enlace de Google Sheets", () => {
    expect(
      parseSpreadsheetId(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit#gid=0`),
    ).toBe(SHEET_ID);
    expect(parseSpreadsheetId(` https://docs.google.com/spreadsheets/d/${SHEET_ID} `)).toBe(
      SHEET_ID,
    );
    expect(
      parseSpreadsheetId(`https://docs.google.com/spreadsheets/d/${SHEET_ID}?usp=sharing`),
    ).toBe(SHEET_ID);
  });

  it("acepta el id solo", () => {
    expect(parseSpreadsheetId(SHEET_ID)).toBe(SHEET_ID);
  });

  it("rechaza lo que no es una planilla de Google", () => {
    for (const bad of [
      "",
      "hola",
      `https://evil.com/spreadsheets/d/${SHEET_ID}`,
      `http://docs.google.com/spreadsheets/d/${SHEET_ID}`,
      `https://docs.google.com/document/d/${SHEET_ID}/edit`,
      "https://docs.google.com/spreadsheets/d/corto/edit",
      `${SHEET_ID}/../x`,
    ]) {
      expect(parseSpreadsheetId(bad)).toBeNull();
    }
  });
});

const lesson: LessonForSheet = {
  id: L,
  // 10 dic 2026, 20:00 UTC = 17:00 en Chile (verano, UTC-3)
  startsAt: new Date("2026-12-10T20:00:00Z"),
  endsAt: new Date("2026-12-10T21:30:00Z"),
  title: "PAES M1 · Grupo A",
  subject: "Matemática",
  teacher: "Camila Rojas",
  modality: "online",
  status: "scheduled",
  attendees: [
    { studentId: S1, name: "Ana Soto", attendance: "present" },
    { studentId: S2, name: "Luis Díaz", attendance: "pending" },
  ],
};

describe("filas", () => {
  it("Clases: fecha y hora de Chile, textos en español y el número de alumnos", () => {
    const row = lessonRow(lesson);
    expect(row).toEqual([
      L,
      "2026-12-10",
      "17:00",
      "18:30",
      "PAES M1 · Grupo A",
      "Matemática",
      "Camila Rojas",
      "Online",
      "Programada",
      2,
    ]);
    expect(row).toHaveLength(READ_ONLY_TABS.Clases.length);
  });

  it("Clases: en invierno Chile es UTC-4", () => {
    const row = lessonRow({
      ...lesson,
      startsAt: new Date("2027-06-10T20:00:00Z"),
      endsAt: new Date("2027-06-10T21:00:00Z"),
    });
    expect(row.slice(1, 4)).toEqual(["2027-06-10", "16:00", "17:00"]);
  });

  it("Asistencia: una fila por alumno, con id estable", () => {
    const rows = attendanceRows(lesson);
    expect(rows.map((r) => r.values[5])).toEqual(["Ana Soto", "Luis Díaz"]);
    expect(rows.map((r) => r.values[6])).toEqual(["Presente", "Sin marcar"]);
    expect(rows[0]!.values).toHaveLength(READ_ONLY_TABS.Asistencia.length);
    expect(rows[0]!.entityId).toBe(attendanceEntityId(L, S1));
  });

  it("Asistencia: si la clase se canceló, lo dice", () => {
    const rows = attendanceRows({ ...lesson, status: "cancelled_by_teacher" });
    expect(rows.every((r) => r.values[6] === "Clase cancelada")).toBe(true);
  });

  it("el id de asistencia es un UUID que depende de la clase y del alumno", () => {
    const a = attendanceEntityId(L, S1);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(attendanceEntityId(L, S1)).toBe(a);
    expect(attendanceEntityId(L, S2)).not.toBe(a);
    expect(attendanceEntityId(S1, L)).not.toBe(a);
  });

  it("Pagos: monto como número (para sumar en la planilla)", () => {
    const row = paymentRow({
      id: "p1",
      createdAt: new Date("2026-12-01T02:00:00Z"), // 30 nov en Chile
      student: "Ana Soto",
      amount: 45_000,
      method: "transfer",
      status: "pending_reconciliation",
      reference: null,
    });
    expect(row).toEqual([
      "p1",
      "2026-11-30",
      "Ana Soto",
      45_000,
      "Transferencia",
      "Por conciliar",
      "",
    ]);
    expect(row).toHaveLength(READ_ONLY_TABS.Pagos.length);
  });

  it("Liquidaciones: montos vacíos mientras es borrador sin calcular", () => {
    expect(
      payrollRow({
        id: "r1",
        period: "2026-11",
        teacher: "Diego Fuentes",
        gross: null,
        withholding: null,
        net: null,
        status: "draft",
      }),
    ).toEqual(["r1", "2026-11", "Diego Fuentes", "", "", "", "Borrador"]);
  });
});

describe("sheetTargetsForEvent", () => {
  it("clases y asistencia", () => {
    for (const type of [
      "lesson.booked",
      "lesson.cancelled",
      "lesson.rescheduled",
      "attendance.marked",
      "attendance.cancelled",
    ]) {
      expect(sheetTargetsForEvent(type, { lessonId: L })).toEqual([{ kind: "lesson", id: L }]);
    }
  });

  it("clases generadas de un grupo y cambios de inscripción", () => {
    expect(sheetTargetsForEvent("lessons.generated", { groupId: L, month: "2026-12" })).toEqual([
      { kind: "group_month", groupId: L, month: "2026-12" },
    ]);
    expect(sheetTargetsForEvent("enrollment.created", { groupId: L })).toEqual([
      { kind: "group_upcoming", groupId: L },
    ]);
  });

  it("pagos y liquidaciones (claves en snake_case)", () => {
    expect(sheetTargetsForEvent("transfer.reported", { payment_id: L })).toEqual([
      { kind: "payment", id: L },
    ]);
    expect(sheetTargetsForEvent("payroll.paid", { run_id: L })).toEqual([
      { kind: "payroll_run", id: L },
    ]);
  });

  it("nada para eventos que no tocan la planilla o con datos malos", () => {
    expect(sheetTargetsForEvent("payment.reminder", { student_id: L })).toEqual([]);
    expect(sheetTargetsForEvent("lesson.booked", { lessonId: "no-uuid" })).toEqual([]);
    expect(sheetTargetsForEvent("lesson.booked", null)).toEqual([]);
    expect(sheetTargetsForEvent("lessons.generated", { groupId: L, month: "diciembre" })).toEqual(
      [],
    );
  });
});

describe("allocateRows", () => {
  it("las nuevas van después de la última usada, en orden; las que ya tienen fila no cambian", () => {
    const rows = allocateRows(new Map([["a", 5]]), ["a", "b", "c"], 7);
    expect([...rows]).toEqual([
      ["a", 5],
      ["b", 8],
      ["c", 9],
    ]);
  });

  it("pestaña vacía: parte en la fila 2 (la 1 es de encabezados)", () => {
    expect([...allocateRows(new Map(), ["x", "y"], null)]).toEqual([
      ["x", 2],
      ["y", 3],
    ]);
  });

  it("no repite si la misma entidad viene dos veces", () => {
    expect([...allocateRows(new Map(), ["x", "x"], null)]).toEqual([["x", 2]]);
  });
});
