import { describe, expect, it } from "vitest";

import {
  computePayroll,
  type PayrollAttendance,
  type PayrollLesson,
  type PayrollRates,
  type PayrollSettings,
} from "./compute-payroll";

const rates: PayrollRates = { defaultHourlyRate: 15000, byKind: {} };
const payAll: PayrollSettings = { payTeacherOnNoShow: true, payTeacherOnLateCancel: true };
const payNone: PayrollSettings = { payTeacherOnNoShow: false, payTeacherOnLateCancel: false };
const BP = 1525; // 15,25 %

function lesson(id: string, over: Partial<PayrollLesson> = {}): PayrollLesson {
  return { id, kind: "group", status: "completed", minutes: 90, ...over };
}

function att(lessonId: string, attendance: PayrollAttendance["attendance"]): PayrollAttendance {
  return { lessonId, attendance };
}

describe("computePayroll · qué clases se pagan", () => {
  it("una clase grupal dictada se paga: minutos × tarifa ÷ 60", () => {
    const r = computePayroll([lesson("a")], [att("a", "present")], rates, payAll, [], BP);
    expect(r.lines).toEqual([
      { lessonId: "a", minutes: 90, hourlyRate: 15000, amount: 22500, rule: "lesson_completed" },
    ]);
  });

  it("una grupal completada se paga aunque no haya llegado nadie", () => {
    const attendance = [att("a", "absent_no_notice"), att("a", "absent_notice")];
    for (const settings of [payAll, payNone]) {
      const r = computePayroll([lesson("a")], attendance, rates, settings, [], BP);
      expect(r.lines.map((l) => l.rule)).toEqual(["lesson_completed"]);
    }
  });

  it("una individual con el alumno presente se paga como dictada", () => {
    const r = computePayroll(
      [lesson("a", { kind: "individual", minutes: 60 })],
      [att("a", "present")],
      rates,
      payNone,
      [],
      BP,
    );
    expect(r.lines).toEqual([
      { lessonId: "a", minutes: 60, hourlyRate: 15000, amount: 15000, rule: "lesson_completed" },
    ]);
  });

  it("una individual completada sin registros de asistencia se paga como dictada", () => {
    const r = computePayroll([lesson("a", { kind: "individual" })], [], rates, payNone, [], BP);
    expect(r.lines.map((l) => l.rule)).toEqual(["lesson_completed"]);
  });

  it("alumno ausente sin aviso: se paga solo si pay_teacher_on_no_show", () => {
    const lessons = [lesson("a", { kind: "individual", minutes: 60 })];
    const attendance = [att("a", "absent_no_notice")];

    const yes = computePayroll(lessons, attendance, rates, payAll, [], BP);
    expect(yes.lines).toEqual([
      { lessonId: "a", minutes: 60, hourlyRate: 15000, amount: 15000, rule: "student_no_show" },
    ]);

    const no = computePayroll(lessons, attendance, rates, payNone, [], BP);
    expect(no.lines).toEqual([]);
  });

  it("alumno ausente con aviso en una individual: no se paga", () => {
    const r = computePayroll(
      [lesson("a", { kind: "individual" })],
      [att("a", "absent_notice")],
      rates,
      payAll,
      [],
      BP,
    );
    expect(r.lines).toEqual([]);
  });

  it("cancelación tardía: se paga solo si pay_teacher_on_late_cancel", () => {
    const lessons = [lesson("a", { kind: "individual", status: "cancelled_late", minutes: 60 })];

    const yes = computePayroll(lessons, [], rates, payAll, [], BP);
    expect(yes.lines).toEqual([
      { lessonId: "a", minutes: 60, hourlyRate: 15000, amount: 15000, rule: "late_cancellation" },
    ]);

    const no = computePayroll(lessons, [], rates, payNone, [], BP);
    expect(no.lines).toEqual([]);
  });

  it("no se pagan las canceladas por el profe, las canceladas a tiempo ni las agendadas", () => {
    const lessons = [
      lesson("a", { status: "cancelled_by_teacher" }),
      lesson("b", { status: "cancelled_in_time", kind: "individual" }),
      lesson("c", { status: "scheduled" }),
    ];
    const attendance = [att("b", "absent_notice"), att("c", "pending")];
    const r = computePayroll(lessons, attendance, rates, payAll, [], BP);
    expect(r.lines).toEqual([]);
    expect(r.gross).toBe(0);
  });

  it("la asistencia de otras clases no influye", () => {
    const r = computePayroll(
      [lesson("a", { kind: "individual" })],
      [att("otra", "absent_notice"), att("a", "present")],
      rates,
      payNone,
      [],
      BP,
    );
    expect(r.lines.map((l) => l.rule)).toEqual(["lesson_completed"]);
  });

  it("mantiene el orden de las clases recibidas", () => {
    const r = computePayroll(
      [lesson("z"), lesson("x", { status: "cancelled_by_teacher" }), lesson("m")],
      [],
      rates,
      payAll,
      [],
      BP,
    );
    expect(r.lines.map((l) => l.lessonId)).toEqual(["z", "m"]);
  });
});

describe("computePayroll · tarifas", () => {
  it("usa la excepción del tipo de clase y, si no hay, la tarifa por defecto", () => {
    const withException: PayrollRates = { defaultHourlyRate: 15000, byKind: { individual: 18000 } };
    const r = computePayroll(
      [lesson("g", { minutes: 60 }), lesson("i", { kind: "individual", minutes: 60 })],
      [att("i", "present")],
      withException,
      payAll,
      [],
      BP,
    );
    expect(r.lines.map((l) => [l.lessonId, l.hourlyRate, l.amount])).toEqual([
      ["g", 15000, 15000],
      ["i", 18000, 18000],
    ]);
  });

  it("una excepción de 0 se respeta (no cae a la tarifa por defecto)", () => {
    const zero: PayrollRates = { defaultHourlyRate: 15000, byKind: { group: 0 } };
    const r = computePayroll([lesson("a")], [], zero, payAll, [], BP);
    expect(r.lines).toEqual([
      { lessonId: "a", minutes: 90, hourlyRate: 0, amount: 0, rule: "lesson_completed" },
    ]);
  });

  it("redondea hacia abajo cada línea y suma las líneas ya redondeadas", () => {
    // 50 min × 14.000 / 60 = 11.666,67 → 11.666 por línea.
    const r = computePayroll(
      [lesson("a", { minutes: 50 }), lesson("b", { minutes: 50 })],
      [],
      { defaultHourlyRate: 14000, byKind: {} },
      payAll,
      [],
      0,
    );
    expect(r.lines.map((l) => l.amount)).toEqual([11666, 11666]);
    expect(r.linesTotal).toBe(23332); // no 23.333
  });
});

describe("computePayroll · totales", () => {
  it("bruto = líneas + ajustes; retención redondeada hacia abajo; líquido = bruto − retención", () => {
    // Como la liquidación de noviembre del seed: 7 clases de 90 min a 14.000 + un ajuste de 21.000.
    const lessons = ["1", "2", "3", "4", "5", "6", "7"].map((id) => lesson(id));
    const r = computePayroll(
      lessons,
      [],
      { defaultHourlyRate: 14000, byKind: {} },
      payAll,
      [{ amount: 21000 }],
      BP,
    );
    expect(r).toMatchObject({
      linesTotal: 147000,
      adjustmentsTotal: 21000,
      gross: 168000,
      withholding: 25620,
      net: 142380,
    });
  });

  it("los ajustes negativos descuentan del bruto", () => {
    const r = computePayroll(
      [lesson("a")],
      [],
      rates,
      payAll,
      [{ amount: 5000 }, { amount: -2500 }],
      0,
    );
    expect(r).toMatchObject({ linesTotal: 22500, adjustmentsTotal: 2500, gross: 25000 });
  });

  it("sin clases ni ajustes todo es 0", () => {
    expect(computePayroll([], [], rates, payAll, [], BP)).toEqual({
      lines: [],
      linesTotal: 0,
      adjustmentsTotal: 0,
      gross: 0,
      withholding: 0,
      net: 0,
    });
  });

  it("solo con ajustes (sin clases) también liquida", () => {
    const r = computePayroll([], [], rates, payAll, [{ amount: 10000 }], BP);
    expect(r).toMatchObject({ gross: 10000, withholding: 1525, net: 8475 });
  });

  it("retención de la liquidación de Camila en noviembre del seed (502.500)", () => {
    // Solo importa el bruto: se arma con un ajuste.
    const r = computePayroll([], [], rates, payAll, [{ amount: 502_500 }], BP);
    expect(r).toMatchObject({ withholding: 76631, net: 425869 });
  });

  it("no modifica los arreglos recibidos", () => {
    const lessons = [lesson("b"), lesson("a")];
    const adjustments = [{ amount: 1000 }];
    const copy = structuredClone({ lessons, adjustments });
    computePayroll(lessons, [], rates, payAll, adjustments, BP);
    expect({ lessons, adjustments }).toEqual(copy);
  });
});

describe("computePayroll · validaciones", () => {
  it("rechaza un bruto negativo (los ajustes no pueden dejarlo bajo 0)", () => {
    expect(() =>
      computePayroll([lesson("a")], [], rates, payAll, [{ amount: -30000 }], BP),
    ).toThrow(RangeError);
  });

  it("rechaza minutos negativos o con decimales", () => {
    expect(() =>
      computePayroll([lesson("a", { minutes: -10 })], [], rates, payAll, [], BP),
    ).toThrow(RangeError);
    expect(() =>
      computePayroll([lesson("a", { minutes: 45.5 })], [], rates, payAll, [], BP),
    ).toThrow(RangeError);
  });

  it("rechaza tarifas negativas o con decimales", () => {
    expect(() =>
      computePayroll([lesson("a")], [], { defaultHourlyRate: -1, byKind: {} }, payAll, [], BP),
    ).toThrow(RangeError);
    expect(() =>
      computePayroll(
        [lesson("a")],
        [],
        { defaultHourlyRate: 15000, byKind: { group: 99.9 } },
        payAll,
        [],
        BP,
      ),
    ).toThrow(RangeError);
  });

  it("rechaza ajustes con decimales", () => {
    expect(() => computePayroll([], [], rates, payAll, [{ amount: 10.5 }], BP)).toThrow(RangeError);
  });

  it("rechaza una retención fuera de 0–10000 puntos base", () => {
    expect(() => computePayroll([], [], rates, payAll, [], 10001)).toThrow(RangeError);
    expect(() => computePayroll([], [], rates, payAll, [], -1)).toThrow(RangeError);
    expect(() => computePayroll([], [], rates, payAll, [], 15.5)).toThrow(RangeError);
  });
});
