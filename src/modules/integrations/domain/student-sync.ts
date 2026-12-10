/**
 * Google Sheets → App: funciones puras para la pestaña Alumnos (sección 8 de
 * la SPEC). La firma del webhook, la huella de una fila y el texto de "Estado".
 */
import { createHash } from "node:crypto";

import { z } from "zod";

import { hmacSha256Hex, safeEqual } from "@/lib/crypto";

import { type CellValue, FIRST_DATA_ROW } from "./sheets";
import type { StudentRowError } from "./student-row";

// ── Firma ───────────────────────────────────────────────────────────

/** Una petición firmada hace más de 5 minutos (o en el futuro) no sirve. */
export const SIGNATURE_TOLERANCE_MS = 5 * 60_000;

/** El Apps Script firma "{timestamp}.{cuerpo}": no se puede cambiar ninguno. */
export const signSheetRequest = (secret: string, timestamp: string, body: string) =>
  hmacSha256Hex(secret, `${timestamp}.${body}`);

export function verifySheetRequest(input: {
  secret: string;
  /** Milisegundos desde 1970, como texto. */
  timestamp: string | null;
  signature: string | null;
  body: string;
  now: Date;
}): boolean {
  const { secret, timestamp, signature, body, now } = input;
  if (!timestamp || !signature || !/^\d{13}$/.test(timestamp)) return false;
  if (Math.abs(now.getTime() - Number(timestamp)) > SIGNATURE_TOLERANCE_MS) return false;
  return safeEqual(signSheetRequest(secret, timestamp, body), signature.toLowerCase());
}

// ── Cuerpo ──────────────────────────────────────────────────────────

/** Una fila cabe de sobra; algo más grande no viene de nuestro script. */
export const MAX_BODY_LENGTH = 20_000;

export const sheetRequestSchema = z.object({
  /** Único por envío: un reintento repite el mismo y no se procesa dos veces. */
  eventId: z.uuid(),
  spreadsheetId: z.string().max(100),
  /** Encabezado → celda. La valida validateStudentRow. */
  row: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
});

// ── Anti-eco y conflictos ───────────────────────────────────────────

/** Lo que se puede cambiar de un alumno desde la planilla. */
export type EditableStudent = { name: string; level: string | null; school: string | null };

/** Huella de los datos editables. */
export const studentFingerprint = ({ name, level, school }: EditableStudent) =>
  createHash("sha256")
    .update(JSON.stringify([name, level, school]))
    .digest("hex");

/**
 * Compara la fila que llegó con lo guardado y con lo último que ambos lados
 * vieron igual (`synced`):
 * - `echo`: la fila dice lo mismo que la app; no hay nada que guardar.
 * - `conflict`: la app cambió sin que la planilla lo viera. Gana la planilla
 *   (es la última versión válida) y queda en la auditoría.
 * - `update`: un cambio normal.
 */
export function compareVersions(
  current: EditableStudent,
  incoming: EditableStudent,
  synced: string | null,
): "echo" | "update" | "conflict" {
  const now = studentFingerprint(current);
  if (now === studentFingerprint(incoming)) return "echo";
  return synced !== null && synced !== now ? "conflict" : "update";
}

// ── Textos y filas ──────────────────────────────────────────────────

export const errorStatus = (errors: readonly StudentRowError[]) =>
  `❌ ${errors.map((e) => e.message).join(" ")}`;

export const SYNCED_STATUS = "✅ Al día";

export type StudentForSheet = EditableStudent & {
  id: string;
  email: string | null;
  isMinor: boolean;
  guardianEmail: string | null;
};

/** Fila de Alumnos, en el orden de STUDENTS_TAB_HEADERS. */
export const studentRow = (s: StudentForSheet, status = SYNCED_STATUS): CellValue[] => [
  s.id,
  s.name,
  s.email ?? "",
  s.isMinor ? "Sí" : "No",
  s.guardianEmail ?? "",
  s.level ?? "",
  s.school ?? "",
  status,
];

/**
 * Dónde está un alumno en la pestaña. Las personas ordenan y borran filas, así
 * que se busca por ID (el suyo o el de su invitación) y, si no, por correo, en
 * lo que hay ahora. null = no está: va al final.
 */
export function findStudentRow(
  rows: readonly (readonly unknown[])[],
  ids: readonly string[],
  email: string | null = null,
): number | null {
  const text = (value: unknown) =>
    String(value ?? "")
      .trim()
      .toLowerCase();
  const byId = rows.findIndex((r) => ids.some((id) => text(r[0]) === id.toLowerCase()));
  const index = byId !== -1 || !email ? byId : rows.findIndex((r) => text(r[2]) === email);
  return index === -1 ? null : index + FIRST_DATA_ROW;
}
