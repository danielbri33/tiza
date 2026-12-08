import { describe, expect, it } from "vitest";

import { type AttendanceSettings, canMarkAttendance } from "./attendance-window";

const settings: AttendanceSettings = { attendanceEditWindowHours: 48 };

/** Clase del miércoles 2 de diciembre, 17:00 a 18:30 en Chile. */
const lesson = {
  startsAt: new Date("2026-12-02T20:00:00Z"),
  endsAt: new Date("2026-12-02T21:30:00Z"),
};
const H = 60 * 60 * 1000;
const afterEnd = (hours: number) => new Date(lesson.endsAt.getTime() + hours * H);

describe("canMarkAttendance · profe", () => {
  it("no puede antes de que empiece la clase", () => {
    const now = new Date(lesson.startsAt.getTime() - 60_000);
    expect(canMarkAttendance(lesson, now, "teacher", settings)).toEqual({
      allowed: false,
      reason: "not_started",
    });
  });

  it("puede desde el minuto en que empieza", () => {
    expect(canMarkAttendance(lesson, lesson.startsAt, "teacher", settings)).toEqual({
      allowed: true,
      mode: "mark",
    });
  });

  it("puede hasta 48 h después del término", () => {
    const almost = new Date(afterEnd(48).getTime() - 1);
    expect(canMarkAttendance(lesson, almost, "teacher", settings)).toEqual({
      allowed: true,
      mode: "mark",
    });
  });

  it("justo a las 48 h se bloquea", () => {
    expect(canMarkAttendance(lesson, afterEnd(48), "teacher", settings)).toEqual({
      allowed: false,
      reason: "locked",
    });
  });

  it("usa la ventana configurada del espacio", () => {
    expect(
      canMarkAttendance(lesson, afterEnd(30), "teacher", { attendanceEditWindowHours: 24 }),
    ).toEqual({ allowed: false, reason: "locked" });
  });
});

describe("canMarkAttendance · dueño y admin", () => {
  it.each(["admin", "owner"] as const)("%s marca normal dentro del plazo", (role) => {
    expect(canMarkAttendance(lesson, afterEnd(1), role, settings)).toEqual({
      allowed: true,
      mode: "mark",
    });
  });

  it.each(["admin", "owner"] as const)("%s corrige pasado el plazo", (role) => {
    expect(canMarkAttendance(lesson, afterEnd(72), role, settings)).toEqual({
      allowed: true,
      mode: "correct",
    });
  });

  it("tampoco marca antes de que empiece", () => {
    const now = new Date(lesson.startsAt.getTime() - H);
    expect(canMarkAttendance(lesson, now, "admin", settings)).toEqual({
      allowed: false,
      reason: "not_started",
    });
  });
});

describe("canMarkAttendance · familias", () => {
  it.each(["guardian", "student"] as const)("%s nunca marca", (role) => {
    expect(canMarkAttendance(lesson, afterEnd(1), role, settings)).toEqual({
      allowed: false,
      reason: "role",
    });
  });
});
