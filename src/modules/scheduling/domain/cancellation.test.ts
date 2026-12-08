import { describe, expect, it } from "vitest";

import { type CancellationSettings, cancellationOutcome } from "./cancellation";

const settings: CancellationSettings = {
  cancellationWindowHours: 24,
  makeupValidityDays: 30,
  payTeacherOnLateCancel: true,
};

/** Miércoles 2 de diciembre de 2026, 17:00 en Chile. */
const lesson = new Date("2026-12-02T20:00:00Z");
const hoursBefore = (h: number) => new Date(lesson.getTime() - h * 60 * 60 * 1000);

describe("cancellationOutcome · cancela el alumno", () => {
  it("con más de 24 h en plan mensual: gratis y con recuperación por 30 días", () => {
    expect(cancellationOutcome(lesson, hoursBefore(48), settings, "student", "monthly")).toEqual({
      lessonStatus: "cancelled_in_time",
      chargeStudent: false,
      payTeacher: false,
      makeup: { reason: "cancelled_in_time", expiresOn: "2027-01-01" },
    });
  });

  it("justo 24 h antes todavía es a tiempo", () => {
    const outcome = cancellationOutcome(lesson, hoursBefore(24), settings, "student", "monthly");
    expect(outcome.lessonStatus).toBe("cancelled_in_time");
  });

  it("un minuto después del límite ya es tarde", () => {
    const now = new Date(hoursBefore(24).getTime() + 60_000);
    const outcome = cancellationOutcome(lesson, now, settings, "student", "monthly");
    expect(outcome.lessonStatus).toBe("cancelled_late");
  });

  it("a tiempo con paquete o clase suelta: gratis pero sin recuperación", () => {
    for (const billing of ["package", "single"] as const) {
      expect(cancellationOutcome(lesson, hoursBefore(30), settings, "student", billing)).toEqual({
        lessonStatus: "cancelled_in_time",
        chargeStudent: false,
        payTeacher: false,
        makeup: null,
      });
    }
  });

  it("con menos de 24 h: cuenta como dictada, se cobra y se paga al profe", () => {
    expect(cancellationOutcome(lesson, hoursBefore(3), settings, "student", "monthly")).toEqual({
      lessonStatus: "cancelled_late",
      chargeStudent: true,
      payTeacher: true,
      makeup: null,
    });
  });

  it("tarde, pero el espacio no le paga al profe en ese caso", () => {
    const outcome = cancellationOutcome(
      lesson,
      hoursBefore(3),
      { ...settings, payTeacherOnLateCancel: false },
      "student",
      "single",
    );
    expect(outcome).toMatchObject({ chargeStudent: true, payTeacher: false });
  });

  it("usa la ventana configurada del espacio", () => {
    const strict = { ...settings, cancellationWindowHours: 48 };
    expect(
      cancellationOutcome(lesson, hoursBefore(30), strict, "student", "monthly").lessonStatus,
    ).toBe("cancelled_late");
  });

  it("no puede cancelar una clase que ya empezó", () => {
    expect(() => cancellationOutcome(lesson, lesson, settings, "student", "monthly")).toThrow(
      RangeError,
    );
    expect(() =>
      cancellationOutcome(lesson, hoursBefore(-1), settings, "student", "monthly"),
    ).toThrow(RangeError);
  });
});

describe("cancellationOutcome · cancela el profe", () => {
  it("no se cobra, no se paga y el alumno recibe recuperación, pague como pague", () => {
    for (const billing of ["monthly", "package", "single"] as const) {
      expect(cancellationOutcome(lesson, hoursBefore(2), settings, "teacher", billing)).toEqual({
        lessonStatus: "cancelled_by_teacher",
        chargeStudent: false,
        payTeacher: false,
        makeup: { reason: "teacher_cancelled", expiresOn: "2027-01-01" },
      });
    }
  });

  it("también si la clase ya empezó (el profe no llegó)", () => {
    const outcome = cancellationOutcome(lesson, hoursBefore(-0.5), settings, "teacher", "monthly");
    expect(outcome.lessonStatus).toBe("cancelled_by_teacher");
  });
});

describe("cancellationOutcome · vencimiento de la recuperación", () => {
  it("se cuenta desde la fecha de la clase en Chile, no en UTC", () => {
    // 31 de diciembre a las 23:30 en Chile = 1 de enero 02:30 UTC.
    const newYearsEve = new Date("2027-01-01T02:30:00Z");
    const now = new Date("2026-12-20T12:00:00Z");
    const outcome = cancellationOutcome(newYearsEve, now, settings, "student", "monthly");
    expect(outcome.makeup?.expiresOn).toBe("2027-01-30");
  });

  it("usa los días de validez del espacio", () => {
    const outcome = cancellationOutcome(
      lesson,
      hoursBefore(48),
      { ...settings, makeupValidityDays: 7 },
      "student",
      "monthly",
    );
    expect(outcome.makeup?.expiresOn).toBe("2026-12-09");
  });
});
