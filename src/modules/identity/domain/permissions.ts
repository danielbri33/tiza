/**
 * Capa de permisos: implementa la matriz de la sección 2 de docs/SPEC.md.
 *
 * Función pura: no consulta la base. Quien la llama arma el `Actor` (sus roles
 * en el espacio actual y con quién está vinculado) y el `Resource` (de quién
 * es lo que quiere tocar). Es la primera barrera; RLS es la segunda.
 *
 * Una persona puede tener varios roles en un espacio (ej. profe y apoderada):
 * puede hacer algo si AL MENOS UNO de sus roles lo permite.
 */

export type Role = "owner" | "admin" | "teacher" | "guardian" | "student";

export type Action =
  // Configurar academia
  | "org.view"
  | "org.edit"
  // Invitar / dar de baja personal (resource.staffRole)
  | "staff.invite"
  | "staff.remove"
  /** Invitar apoderados y alumnos (familias) al espacio. */
  | "family.invite"
  // Datos de alumnos y apoderados (resource.studentId)
  | "student.view"
  | "student.edit"
  // Disponibilidad del profe (resource.teacherId)
  | "availability.view"
  | "availability.edit"
  /** Crear grupos, inscribir alumnos y generar las clases del mes. */
  | "group.manage"
  // Ver clases y reservar / cancelar / reagendar (resource.teacherId o studentId)
  | "lesson.view"
  | "booking.manage"
  // Asistencia
  | "attendance.view"
  | "attendance.mark"
  /** Corregir asistencia ya bloqueada (pasadas 48 h). Siempre con motivo. */
  | "attendance.correct"
  // Notas, tareas, materiales (resource.studentId)
  | "tracking.view"
  | "tracking.edit"
  | "assignment.submit"
  // Estado de cuenta y pagos (resource.studentId)
  | "billing.view"
  /** Registrar pagos y conciliar transferencias. */
  | "billing.record"
  /** Pagar en línea o informar una transferencia (familias). */
  | "billing.pay"
  // Anular pago / reembolsar
  | "payment.refund"
  | "payment.requestRefund"
  // Liquidaciones (resource.teacherId)
  | "payroll.view"
  | "payroll.prepare"
  | "payroll.approve"
  | "payroll.markPaid"
  | "payroll.object"
  // Reportes (resource.reportKind + teacherId / studentId)
  | "reports.view"
  // Auditoría
  | "audit.view";

/** Quién intenta la acción, dentro del espacio actual. */
export type Actor = {
  userId: string;
  roles: readonly Role[];
  /** Si es profe: su id de profe y los alumnos de sus clases o grupos. */
  teacherId?: string;
  teacherStudentIds?: readonly string[];
  /** Si es apoderado: los alumnos de los que es apoderado. */
  guardianStudentIds?: readonly string[];
  /** Si es alumno: su id de alumno y si es menor de 18. */
  studentId?: string;
  studentIsMinor?: boolean;
};

export type ReportKind = "financial" | "operational" | "teacher" | "student";

/** Sobre qué se hace la acción. Solo se llenan los campos que importan. */
export type Resource = {
  teacherId?: string;
  studentId?: string;
  /** Rol de la persona que se invita o da de baja. */
  staffRole?: Role;
  reportKind?: ReportKind;
};

type Rule = (actor: Actor, resource: Resource) => boolean;

const always: Rule = () => true;

// ── Vínculos ────────────────────────────────────────────────────────

const ownTeacher: Rule = (a, r) => a.teacherId !== undefined && r.teacherId === a.teacherId;

const teachesStudent: Rule = (a, r) =>
  r.studentId !== undefined && (a.teacherStudentIds ?? []).includes(r.studentId);

const guardsStudent: Rule = (a, r) =>
  r.studentId !== undefined && (a.guardianStudentIds ?? []).includes(r.studentId);

const isSelf: Rule = (a, r) => a.studentId !== undefined && r.studentId === a.studentId;

const isAdultSelf: Rule = (a, r) => isSelf(a, r) && a.studentIsMinor === false;

// ── Matriz ──────────────────────────────────────────────────────────
// Si un rol no aparece en una acción, no puede hacerla (❌ por defecto).

const STAFF_ROLES: readonly Role[] = ["owner", "admin", "teacher"];

const matrix: Record<Action, Partial<Record<Role, Rule>>> = {
  "org.view": { owner: always, admin: always },
  "org.edit": { owner: always },

  "staff.invite": {
    owner: (_, r) => r.staffRole !== undefined && STAFF_ROLES.includes(r.staffRole),
    admin: (_, r) => r.staffRole === "teacher",
  },
  "staff.remove": {
    owner: (_, r) => r.staffRole !== undefined && STAFF_ROLES.includes(r.staffRole),
    admin: (_, r) => r.staffRole === "teacher",
  },
  "family.invite": { owner: always, admin: always },
  "group.manage": { owner: always, admin: always },

  "student.view": {
    owner: always,
    admin: always,
    teacher: teachesStudent,
    guardian: guardsStudent,
    student: isSelf,
  },
  // El apoderado edita los datos de contacto de sus pupilos.
  "student.edit": { owner: always, admin: always, guardian: guardsStudent },

  "availability.view": { owner: always, admin: always, teacher: ownTeacher },
  "availability.edit": { owner: always, admin: always, teacher: ownTeacher },

  "lesson.view": {
    owner: always,
    admin: always,
    teacher: ownTeacher,
    guardian: guardsStudent,
    student: isSelf,
  },
  // El plazo de cancelación (24 h) lo decide el dominio de agenda, no esta capa.
  "booking.manage": {
    owner: always,
    admin: always,
    teacher: ownTeacher,
    guardian: guardsStudent,
    student: isAdultSelf,
  },

  "attendance.view": {
    owner: always,
    admin: always,
    teacher: ownTeacher,
    guardian: guardsStudent,
    student: isSelf,
  },
  "attendance.mark": { owner: always, admin: always, teacher: ownTeacher },
  "attendance.correct": { owner: always, admin: always },

  "tracking.view": {
    owner: always,
    admin: always,
    teacher: teachesStudent,
    guardian: guardsStudent,
    student: isSelf,
  },
  "tracking.edit": { owner: always, teacher: teachesStudent },
  "assignment.submit": { student: isSelf },

  "billing.view": {
    owner: always,
    admin: always,
    guardian: guardsStudent,
    student: isAdultSelf,
  },
  "billing.record": { owner: always, admin: always },
  "billing.pay": { guardian: guardsStudent, student: isAdultSelf },

  "payment.refund": { owner: always },
  "payment.requestRefund": { owner: always, admin: always },

  "payroll.view": { owner: always, admin: always, teacher: ownTeacher },
  "payroll.prepare": { owner: always, admin: always },
  "payroll.approve": { owner: always },
  "payroll.markPaid": { owner: always },
  "payroll.object": { teacher: ownTeacher },

  "reports.view": {
    owner: always,
    // Reportes operativos (agenda, asistencia, horas): todo menos lo financiero.
    admin: (_, r) => r.reportKind !== undefined && r.reportKind !== "financial",
    teacher: (a, r) => r.reportKind === "teacher" && ownTeacher(a, r),
    guardian: (a, r) => r.reportKind === "student" && guardsStudent(a, r),
  },

  "audit.view": { owner: always },
};

/** ¿Puede `actor` hacer `action` sobre `resource`? */
export function can(actor: Actor, action: Action, resource: Resource = {}): boolean {
  const rules = matrix[action];
  return actor.roles.some((role) => rules[role]?.(actor, resource) ?? false);
}

/** Lista de acciones, útil para tests y para la UI. */
export const ACTIONS = Object.keys(matrix) as Action[];
