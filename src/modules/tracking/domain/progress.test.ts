import { describe, expect, it } from "vitest";

import {
  type ProgressAttendance,
  type ProgressNote,
  type ProgressSubmission,
  studentProgress,
} from "./progress";

const MONTH = "2026-11";

const att = (date: string, attendance: ProgressAttendance["attendance"]): ProgressAttendance => ({
  date,
  attendance,
});
const sub = (
  dueOn: string,
  status: ProgressSubmission["status"],
  scoreTenths: number | null = null,
): ProgressSubmission => ({ dueOn, status, scoreTenths });
const note = (date: string, topic: string): ProgressNote => ({ date, topic });

describe("studentProgress · asistencia", () => {
  it("presentes / clases marcadas, en puntos base", () => {
    const r = studentProgress(
      [
        att("2026-11-03", "present"),
        att("2026-11-05", "present"),
        att("2026-11-10", "present"),
        att("2026-11-12", "absent_no_notice"),
      ],
      [],
      [],
      MONTH,
    );
    expect(r).toMatchObject({ present: 3, marked: 4, attendanceBp: 7500 });
  });

  it("las ausencias con aviso también cuentan como marcadas", () => {
    const r = studentProgress(
      [att("2026-11-03", "present"), att("2026-11-05", "absent_notice")],
      [],
      [],
      MONTH,
    );
    expect(r.attendanceBp).toBe(5000);
  });

  it("las pendientes (sin marcar) no cuentan", () => {
    const r = studentProgress(
      [att("2026-11-03", "present"), att("2026-11-28", "pending")],
      [],
      [],
      MONTH,
    );
    expect(r).toMatchObject({ present: 1, marked: 1, attendanceBp: 10000 });
  });

  it("redondea hacia abajo", () => {
    // 2 de 3 = 66,666… % → 6666 pb
    const r = studentProgress(
      [
        att("2026-11-03", "present"),
        att("2026-11-05", "present"),
        att("2026-11-10", "absent_notice"),
      ],
      [],
      [],
      MONTH,
    );
    expect(r.attendanceBp).toBe(6666);
  });

  it("sin clases marcadas el porcentaje es null (no 0)", () => {
    expect(studentProgress([], [], [], MONTH)).toMatchObject({
      present: 0,
      marked: 0,
      attendanceBp: null,
    });
    expect(studentProgress([att("2026-11-03", "pending")], [], [], MONTH).attendanceBp).toBeNull();
  });

  it("solo cuenta las clases del mes pedido", () => {
    const r = studentProgress(
      [
        att("2026-10-31", "absent_no_notice"),
        att("2026-11-01", "present"),
        att("2026-11-30", "present"),
        att("2026-12-01", "absent_no_notice"),
      ],
      [],
      [],
      MONTH,
    );
    expect(r).toMatchObject({ present: 2, marked: 2, attendanceBp: 10000 });
  });
});

describe("studentProgress · promedio de notas", () => {
  it("promedia en décimas las tareas calificadas del mes", () => {
    const r = studentProgress(
      [],
      [sub("2026-11-10", "graded", 50), sub("2026-11-20", "graded", 60)],
      [],
      MONTH,
    );
    expect(r).toMatchObject({ averageTenths: 55, gradedCount: 2 });
  });

  it("redondea hacia arriba desde 0,05 (3,95 → 4,0)", () => {
    const r = studentProgress(
      [],
      [sub("2026-11-10", "graded", 39), sub("2026-11-20", "graded", 40)],
      [],
      MONTH,
    );
    expect(r.averageTenths).toBe(40);
  });

  it("bajo 0,05 redondea hacia abajo (5,43 → 5,4)", () => {
    // (54 + 54 + 55) / 3 = 54,33… décimas
    const r = studentProgress(
      [],
      [
        sub("2026-11-03", "graded", 54),
        sub("2026-11-10", "graded", 54),
        sub("2026-11-17", "graded", 55),
      ],
      [],
      MONTH,
    );
    expect(r.averageTenths).toBe(54);
  });

  it("5,45 → 5,5 y 6,95 → 7,0 (el borde exacto sube)", () => {
    const up = (a: number, b: number) =>
      studentProgress(
        [],
        [sub("2026-11-03", "graded", a), sub("2026-11-10", "graded", b)],
        [],
        MONTH,
      ).averageTenths;
    expect(up(54, 55)).toBe(55);
    expect(up(69, 70)).toBe(70);
  });

  it("las no calificadas no entran al promedio", () => {
    const r = studentProgress(
      [],
      [
        sub("2026-11-03", "graded", 70),
        sub("2026-11-10", "submitted"),
        sub("2026-11-17", "missing"),
        sub("2026-11-24", "pending"),
      ],
      [],
      MONTH,
    );
    expect(r).toMatchObject({ averageTenths: 70, gradedCount: 1 });
  });

  it("sin notas el promedio es null", () => {
    expect(
      studentProgress([], [sub("2026-11-03", "submitted")], [], MONTH).averageTenths,
    ).toBeNull();
  });

  it("rechaza notas fuera de 1,0–7,0 o con decimales", () => {
    expect(() => studentProgress([], [sub("2026-11-03", "graded", 9)], [], MONTH)).toThrow(
      RangeError,
    );
    expect(() => studentProgress([], [sub("2026-11-03", "graded", 71)], [], MONTH)).toThrow(
      RangeError,
    );
    expect(() => studentProgress([], [sub("2026-11-03", "graded", 55.5)], [], MONTH)).toThrow(
      RangeError,
    );
  });
});

describe("studentProgress · tareas", () => {
  it("cuenta entregadas (entregada o calificada) sobre las del mes", () => {
    const r = studentProgress(
      [],
      [
        sub("2026-11-03", "graded", 60),
        sub("2026-11-10", "submitted"),
        sub("2026-11-17", "missing"),
        sub("2026-11-24", "pending"),
        sub("2026-12-01", "submitted"), // otro mes
      ],
      [],
      MONTH,
    );
    expect(r).toMatchObject({ submitted: 2, assigned: 4 });
  });
});

describe("studentProgress · temas", () => {
  it("temas del mes en orden de fecha, sin repetir", () => {
    const r = studentProgress(
      [],
      [],
      [
        note("2026-11-12", "Funciones"),
        note("2026-11-03", "Álgebra"),
        note("2026-11-05", "álgebra "),
        note("2026-11-19", "Geometría"),
        note("2026-10-29", "Números"),
      ],
      MONTH,
    );
    // "álgebra " repetido (distinto en mayúsculas y espacios): se queda el primero.
    expect(r.topics).toEqual(["Álgebra", "Funciones", "Geometría"]);
  });

  it("ignora temas vacíos", () => {
    const r = studentProgress(
      [],
      [],
      [note("2026-11-03", "  "), note("2026-11-05", "Ensayo")],
      MONTH,
    );
    expect(r.topics).toEqual(["Ensayo"]);
  });
});

describe("studentProgress · general", () => {
  it("devuelve el mes y todo en cero sin datos", () => {
    expect(studentProgress([], [], [], MONTH)).toEqual({
      month: MONTH,
      present: 0,
      marked: 0,
      attendanceBp: null,
      averageTenths: null,
      gradedCount: 0,
      submitted: 0,
      assigned: 0,
      topics: [],
    });
  });

  it("rechaza un mes inválido", () => {
    expect(() => studentProgress([], [], [], "2026-13")).toThrow(RangeError);
    expect(() => studentProgress([], [], [], "noviembre")).toThrow(RangeError);
  });

  it("no modifica los arreglos recibidos", () => {
    const notes = [note("2026-11-12", "B"), note("2026-11-03", "A")];
    const copy = structuredClone(notes);
    studentProgress([], [], notes, MONTH);
    expect(notes).toEqual(copy);
  });
});
