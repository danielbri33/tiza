/**
 * Google Sheets, lado App → Sheets (sección 8 de la SPEC). Funciones puras:
 * qué pestañas hay, cómo se arma cada fila y qué filas mueve cada evento.
 */
import { createHash } from "node:crypto";

import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";

import { STUDENT_COLUMNS } from "./student-row";

// ── Pestañas ────────────────────────────────────────────────────────

/** Pestañas de solo lectura que escribe Tiza. */
export const READ_ONLY_TABS = {
  Clases: [
    "ID",
    "Fecha",
    "Hora",
    "Término",
    "Clase",
    "Asignatura",
    "Profe",
    "Modalidad",
    "Estado",
    "Alumnos",
  ],
  Asistencia: ["ID clase", "Fecha", "Hora", "Clase", "Profe", "Alumno", "Asistencia"],
  Pagos: ["ID", "Fecha", "Alumno", "Monto", "Medio", "Estado", "Referencia"],
  Liquidaciones: ["ID", "Período", "Profe", "Bruto", "Retención", "Líquido", "Estado"],
} as const;

export type ReadOnlyTab = keyof typeof READ_ONLY_TABS;
export const READ_ONLY_TAB_NAMES = Object.keys(READ_ONLY_TABS) as ReadOnlyTab[];

/** La pestaña editable (Sheets → App, paso siguiente): columnas + "Estado". */
export const STUDENTS_TAB = "Alumnos";
export const STUDENTS_TAB_HEADERS = [...STUDENT_COLUMNS, "Estado"] as const;

/** Lo que se guarda en sheet_connections.tabs. */
export const CONNECTION_TABS: Record<string, "read_only" | "bidirectional"> = {
  ...Object.fromEntries(READ_ONLY_TAB_NAMES.map((t) => [t, "read_only"])),
  [STUDENTS_TAB]: "bidirectional",
};

/** Fila 1: encabezados; los datos parten en la 2. */
export const FIRST_DATA_ROW = 2;

export type CellValue = string | number;

// ── URL de la planilla ──────────────────────────────────────────────

/**
 * Id de la planilla desde su enlace ("…/spreadsheets/d/{id}/edit…") o el id
 * solo. null si no parece una planilla de Google.
 */
export function parseSpreadsheetId(input: string): string | null {
  const text = input.trim();
  const fromUrl =
    /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]{20,100})(?:[/?#]|$)/.exec(text);
  if (fromUrl) return fromUrl[1]!;
  return /^[A-Za-z0-9_-]{20,100}$/.test(text) ? text : null;
}

export const spreadsheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${id}/edit`;

// ── Filas ───────────────────────────────────────────────────────────

const SANTIAGO = "America/Santiago";
/** Fecha "2026-12-09" (se ordena bien como texto) y hora "17:00", en Chile. */
const day = (d: Date) => format(new TZDate(d, SANTIAGO), "yyyy-MM-dd");
const time = (d: Date) => format(new TZDate(d, SANTIAGO), "HH:mm");

const LESSON_STATUS: Record<string, string> = {
  scheduled: "Programada",
  completed: "Dictada",
  cancelled_in_time: "Cancelada",
  cancelled_late: "Cancelada tarde",
  cancelled_by_teacher: "Cancelada por el profe",
};
const ATTENDANCE: Record<string, string> = {
  pending: "Sin marcar",
  present: "Presente",
  absent_notice: "Ausente con aviso",
  absent_no_notice: "Ausente sin aviso",
};
const PAYMENT_STATUS: Record<string, string> = {
  pending: "Pendiente",
  pending_reconciliation: "Por conciliar",
  approved: "Aprobado",
  rejected: "Rechazado",
  refunded: "Devuelto",
  cancelled: "Anulado",
};
const PAYMENT_METHOD: Record<string, string> = {
  mercadopago: "Mercado Pago",
  transfer: "Transferencia",
};
const RUN_STATUS: Record<string, string> = {
  draft: "Borrador",
  in_review: "En revisión",
  approved: "Aprobada",
  paid: "Pagada",
};

export type LessonForSheet = {
  id: string;
  startsAt: Date;
  endsAt: Date;
  title: string;
  subject: string;
  teacher: string;
  modality: "in_person" | "online";
  status: string;
  attendees: { studentId: string; name: string; attendance: string }[];
};

export function lessonRow(l: LessonForSheet): CellValue[] {
  return [
    l.id,
    day(l.startsAt),
    time(l.startsAt),
    time(l.endsAt),
    l.title,
    l.subject,
    l.teacher,
    l.modality === "online" ? "Online" : "Presencial",
    LESSON_STATUS[l.status] ?? l.status,
    l.attendees.length,
  ];
}

/** Una fila de Asistencia por alumno de la clase. */
export function attendanceRows(l: LessonForSheet): { entityId: string; values: CellValue[] }[] {
  const cancelled = l.status.startsWith("cancelled");
  return l.attendees.map((a) => ({
    entityId: attendanceEntityId(l.id, a.studentId),
    values: [
      l.id,
      day(l.startsAt),
      time(l.startsAt),
      l.title,
      l.teacher,
      a.name,
      cancelled ? "Clase cancelada" : (ATTENDANCE[a.attendance] ?? a.attendance),
    ],
  }));
}

/**
 * Id estable (formato UUID) para la fila de un alumno en una clase: la tabla
 * de vínculos guarda un UUID por fila y la asistencia no tiene id propio.
 */
export function attendanceEntityId(lessonId: string, studentId: string): string {
  const h = createHash("sha256").update(`attendance:${lessonId}:${studentId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export type PaymentForSheet = {
  id: string;
  createdAt: Date;
  student: string;
  amount: number;
  method: string;
  status: string;
  reference: string | null;
};

export function paymentRow(p: PaymentForSheet): CellValue[] {
  return [
    p.id,
    day(p.createdAt),
    p.student,
    p.amount,
    PAYMENT_METHOD[p.method] ?? p.method,
    PAYMENT_STATUS[p.status] ?? p.status,
    p.reference ?? "",
  ];
}

export type PayrollRunForSheet = {
  id: string;
  period: string;
  teacher: string;
  gross: number | null;
  withholding: number | null;
  net: number | null;
  status: string;
};

export function payrollRow(r: PayrollRunForSheet): CellValue[] {
  return [
    r.id,
    r.period,
    r.teacher,
    r.gross ?? "",
    r.withholding ?? "",
    r.net ?? "",
    RUN_STATUS[r.status] ?? r.status,
  ];
}

// ── Eventos → filas ─────────────────────────────────────────────────

/** Qué hay que volver a escribir en la planilla por un evento del outbox. */
export type SheetTarget =
  | { kind: "lesson"; id: string }
  | { kind: "group_month"; groupId: string; month: string }
  | { kind: "group_upcoming"; groupId: string }
  | { kind: "payment"; id: string }
  | { kind: "payroll_run"; id: string };

const LESSON_EVENTS = new Set([
  "lesson.booked",
  "lesson.cancelled",
  "lesson.rescheduled",
  "attendance.cancelled",
  "attendance.marked",
]);
const PAYMENT_EVENTS = new Set([
  "payment.received",
  "payment.refunded",
  "transfer.reported",
  "transfer.rejected",
  "booking.payment_unapplied",
]);
const PAYROLL_EVENTS = new Set([
  "payroll.prepared",
  "payroll.in_review",
  "payroll.approved",
  "payroll.paid",
  "payroll.returned_to_draft",
]);

/** Tipos de evento que mueven la planilla (para registrar los manejadores). */
export const SHEET_EVENT_TYPES = [
  ...LESSON_EVENTS,
  "lessons.generated",
  "enrollment.created",
  "enrollment.ended",
  ...PAYMENT_EVENTS,
  ...PAYROLL_EVENTS,
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (payload: unknown, key: string): string | null => {
  if (typeof payload !== "object" || payload === null) return null;
  const value = (payload as Record<string, unknown>)[key];
  return typeof value === "string" ? value : null;
};
const uuidOf = (payload: unknown, key: string) => {
  const value = str(payload, key);
  return value && UUID.test(value) ? value : null;
};

/**
 * Filas que mueve un evento. Lista vacía = el evento no toca la planilla (o
 * le faltan datos: no hay nada que reintentar).
 */
export function sheetTargetsForEvent(type: string, payload: unknown): SheetTarget[] {
  if (LESSON_EVENTS.has(type)) {
    const id = uuidOf(payload, "lessonId");
    return id ? [{ kind: "lesson", id }] : [];
  }
  if (type === "lessons.generated") {
    const groupId = uuidOf(payload, "groupId");
    const month = str(payload, "month");
    return groupId && month && /^\d{4}-\d{2}$/.test(month)
      ? [{ kind: "group_month", groupId, month }]
      : [];
  }
  if (type === "enrollment.created" || type === "enrollment.ended") {
    const groupId = uuidOf(payload, "groupId");
    return groupId ? [{ kind: "group_upcoming", groupId }] : [];
  }
  if (PAYMENT_EVENTS.has(type)) {
    const id = uuidOf(payload, "payment_id");
    return id ? [{ kind: "payment", id }] : [];
  }
  if (PAYROLL_EVENTS.has(type)) {
    const id = uuidOf(payload, "run_id");
    return id ? [{ kind: "payroll_run", id }] : [];
  }
  return [];
}

// ── Números de fila ─────────────────────────────────────────────────

/**
 * Asigna número de fila a las entidades que aún no tienen: siguen a la última
 * usada de la pestaña (o a la fila 2 si está vacía), en el orden recibido.
 */
export function allocateRows(
  existing: ReadonlyMap<string, number>,
  entityIds: readonly string[],
  lastUsed: number | null,
): Map<string, number> {
  const rows = new Map(existing);
  let next = Math.max(lastUsed ?? FIRST_DATA_ROW - 1, FIRST_DATA_ROW - 1) + 1;
  for (const id of entityIds) {
    if (!rows.has(id)) rows.set(id, next++);
  }
  return rows;
}
