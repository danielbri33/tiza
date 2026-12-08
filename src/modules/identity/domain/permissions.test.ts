import { describe, expect, it } from "vitest";

import { ACTIONS, type Action, type Actor, can, type Resource } from "./permissions";

// ── Personas de prueba ──────────────────────────────────────────────
// Todas vinculadas al mismo alumno (S1) y profe (T1), para probar "lo propio".

const T1 = "teacher-1";
const S1 = "student-1";
const OTHER_TEACHER = "teacher-9";
const OTHER_STUDENT = "student-9";

const actors = {
  owner: { userId: "u-owner", roles: ["owner"] },
  admin: { userId: "u-admin", roles: ["admin"] },
  teacher: { userId: "u-teacher", roles: ["teacher"], teacherId: T1, teacherStudentIds: [S1] },
  guardian: { userId: "u-guardian", roles: ["guardian"], guardianStudentIds: [S1] },
  adult: { userId: "u-adult", roles: ["student"], studentId: S1, studentIsMinor: false },
  minor: { userId: "u-minor", roles: ["student"], studentId: S1, studentIsMinor: true },
} satisfies Record<string, Actor>;

type Who = keyof typeof actors;
const WHO = Object.keys(actors) as Who[];

/** Recurso "propio": el profe, el alumno y el rol que corresponden a cada persona. */
const own: Resource = { teacherId: T1, studentId: S1, staffRole: "teacher" };

// ── Matriz de la SPEC (sección 2) ───────────────────────────────────
//                                         dueño admin profe apod. mayor menor
type Row = [Action, Resource, boolean, boolean, boolean, boolean, boolean, boolean];
const Y = true;
const n = false;

const MATRIX: Row[] = [
  // Configurar academia: ✅ dueño · 👁 admin
  ["org.view", own, Y, Y, n, n, n, n],
  ["org.edit", own, Y, n, n, n, n, n],
  // Invitar / dar de baja personal: ✅ dueño · ✅ admin solo profes
  ["staff.invite", own, Y, Y, n, n, n, n],
  ["staff.remove", own, Y, Y, n, n, n, n],
  // Altas de familias (solo por invitación): las hacen dueño y admin
  ["family.invite", own, Y, Y, n, n, n, n],
  // Grupos e inscripciones (parte de "reservar" en la SPEC): dueño y admin
  ["group.manage", own, Y, Y, n, n, n, n],
  // Datos de alumnos: ✅ ✅ · 👁 sus alumnos · ✅ contacto de sus pupilos · 👁 suyos
  ["student.view", own, Y, Y, Y, Y, Y, Y],
  ["student.edit", own, Y, Y, n, Y, n, n],
  // Disponibilidad del profe: ✅ ✅ · ✅ la suya
  ["availability.view", own, Y, Y, Y, n, n, n],
  ["availability.edit", own, Y, Y, Y, n, n, n],
  // Reservar / cancelar: ✅ ✅ · sus clases · sus pupilos · ✅ si es mayor · 👁 si es menor
  ["lesson.view", own, Y, Y, Y, Y, Y, Y],
  ["booking.manage", own, Y, Y, Y, Y, Y, n],
  // Asistencia: ✅ · ✅ corrige con motivo · ✅ sus clases · 👁 · 👁
  ["attendance.view", own, Y, Y, Y, Y, Y, Y],
  ["attendance.mark", own, Y, Y, Y, n, n, n],
  ["attendance.correct", own, Y, Y, n, n, n, n],
  // Notas, tareas, materiales: ✅ · 👁 · ✅ sus alumnos · 👁 · 👁 y entrega
  ["tracking.view", own, Y, Y, Y, Y, Y, Y],
  ["tracking.edit", own, Y, n, Y, n, n, n],
  ["assignment.submit", own, n, n, n, n, Y, Y],
  // Estado de cuenta: ✅ · ✅ registra y concilia · ❌ · 👁 y paga · mayor 👁 y paga · menor ❌
  ["billing.view", own, Y, Y, n, Y, Y, n],
  ["billing.record", own, Y, Y, n, n, n, n],
  ["billing.pay", own, n, n, n, Y, Y, n],
  // Anular pago / reembolsar: ✅ dueño · admin pide al dueño
  ["payment.refund", own, Y, n, n, n, n, n],
  ["payment.requestRefund", own, Y, Y, n, n, n, n],
  // Liquidaciones: ✅ aprueba y paga · ✅ prepara · 👁 las suyas y objeta
  ["payroll.view", own, Y, Y, Y, n, n, n],
  ["payroll.prepare", own, Y, Y, n, n, n, n],
  ["payroll.approve", own, Y, n, n, n, n, n],
  ["payroll.markPaid", own, Y, n, n, n, n, n],
  ["payroll.object", own, n, n, Y, n, n, n],
  // Reportes: ✅ · ✅ operativos · 👁 suyos · 👁 de su pupilo · ❌
  ["reports.view", { ...own, reportKind: "operational" }, Y, Y, n, n, n, n],
  ["reports.view", { ...own, reportKind: "financial" }, Y, n, n, n, n, n],
  ["reports.view", { ...own, reportKind: "teacher" }, Y, Y, Y, n, n, n],
  ["reports.view", { ...own, reportKind: "student" }, Y, Y, n, Y, n, n],
  // Auditoría: 👁 solo dueño
  ["audit.view", own, Y, n, n, n, n, n],
];

const cases = MATRIX.flatMap(([action, resource, ...expected]) =>
  WHO.map((who, i) => ({
    action,
    resource,
    who,
    expected: expected[i]!,
    label: resource.reportKind ? `${action} (${resource.reportKind})` : action,
  })),
);

describe("can(): matriz de permisos de la SPEC", () => {
  it.each(cases)("$label · $who → $expected", ({ action, resource, who, expected }) => {
    expect(can(actors[who], action, resource)).toBe(expected);
  });

  it("la matriz de tests cubre todas las acciones", () => {
    const tested = new Set(MATRIX.map(([action]) => action));
    expect(ACTIONS.filter((a) => !tested.has(a))).toEqual([]);
  });
});

// ── Casos límite: lo ajeno ──────────────────────────────────────────

describe("can(): cada uno solo lo suyo", () => {
  it("el profe no ve alumnos que no son de sus clases", () => {
    expect(can(actors.teacher, "student.view", { studentId: OTHER_STUDENT })).toBe(false);
    expect(can(actors.teacher, "tracking.edit", { studentId: OTHER_STUDENT })).toBe(false);
  });

  it("el profe no toca la disponibilidad, las clases ni la liquidación de otro profe", () => {
    const other = { teacherId: OTHER_TEACHER };
    expect(can(actors.teacher, "availability.edit", other)).toBe(false);
    expect(can(actors.teacher, "attendance.mark", other)).toBe(false);
    expect(can(actors.teacher, "payroll.view", other)).toBe(false);
    expect(can(actors.teacher, "payroll.object", other)).toBe(false);
  });

  it("el apoderado no ve ni paga lo de alumnos que no son sus pupilos", () => {
    const other = { studentId: OTHER_STUDENT };
    expect(can(actors.guardian, "student.view", other)).toBe(false);
    expect(can(actors.guardian, "billing.view", other)).toBe(false);
    expect(can(actors.guardian, "billing.pay", other)).toBe(false);
    expect(can(actors.guardian, "booking.manage", other)).toBe(false);
  });

  it("el alumno solo ve lo suyo", () => {
    const other = { studentId: OTHER_STUDENT };
    expect(can(actors.adult, "lesson.view", other)).toBe(false);
    expect(can(actors.adult, "billing.view", other)).toBe(false);
    expect(can(actors.minor, "assignment.submit", other)).toBe(false);
  });

  it("si falta el dato del recurso, se niega (no se asume que es propio)", () => {
    expect(can(actors.teacher, "student.view")).toBe(false);
    expect(can(actors.guardian, "billing.view")).toBe(false);
    expect(can(actors.adult, "booking.manage")).toBe(false);
    expect(can(actors.admin, "staff.invite")).toBe(false);
  });

  it("un alumno sin dato de edad se trata como menor (no puede pagar ni reservar)", () => {
    const unknownAge: Actor = { userId: "u-x", roles: ["student"], studentId: S1 };
    expect(can(unknownAge, "booking.manage", { studentId: S1 })).toBe(false);
    expect(can(unknownAge, "billing.pay", { studentId: S1 })).toBe(false);
  });
});

describe("can(): invitar personal", () => {
  it("el admin solo invita o da de baja profes", () => {
    expect(can(actors.admin, "staff.invite", { staffRole: "teacher" })).toBe(true);
    expect(can(actors.admin, "staff.invite", { staffRole: "admin" })).toBe(false);
    expect(can(actors.admin, "staff.remove", { staffRole: "owner" })).toBe(false);
  });

  it("el dueño invita a cualquier rol del personal, pero no a familias (eso es otra acción)", () => {
    expect(can(actors.owner, "staff.invite", { staffRole: "admin" })).toBe(true);
    expect(can(actors.owner, "staff.invite", { staffRole: "guardian" })).toBe(false);
  });
});

describe("can(): varios roles", () => {
  const teacherAndGuardian: Actor = {
    userId: "u-both",
    roles: ["teacher", "guardian"],
    teacherId: T1,
    teacherStudentIds: [],
    guardianStudentIds: [S1],
  };

  it("basta con que un rol lo permita", () => {
    // Como profe no puede ver pagos; como apoderada, sí los de su pupilo.
    expect(can(teacherAndGuardian, "billing.view", { studentId: S1 })).toBe(true);
    expect(can(teacherAndGuardian, "availability.edit", { teacherId: T1 })).toBe(true);
  });

  it("no suma permisos que ningún rol tiene", () => {
    expect(can(teacherAndGuardian, "payroll.approve")).toBe(false);
    expect(can(teacherAndGuardian, "billing.view", { studentId: OTHER_STUDENT })).toBe(false);
  });

  it("sin roles no puede nada", () => {
    const nobody: Actor = { userId: "u-none", roles: [] };
    expect(ACTIONS.some((action) => can(nobody, action, own))).toBe(false);
  });
});
