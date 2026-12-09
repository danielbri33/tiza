/** Campanita de notificaciones (SPEC: transversal). Funciones puras. */

/** Tipos de aviso. Cada fase agrega los suyos. */
export type NotificationKind =
  | "lesson_missing_link"
  | "attendance_missing"
  | "absences_in_row"
  | "transfer_pending"
  | "overdue"
  | "payment_due"
  | (string & {});

/** Lo que muestra el número de la campanita: "1"…"9", "9+" o nada. */
export function badgeLabel(unread: number): string | null {
  if (unread <= 0) return null;
  return unread > 9 ? "9+" : String(unread);
}

/** Texto para lectores de pantalla del botón de la campanita. */
export function bellLabel(unread: number): string {
  if (unread <= 0) return "Notificaciones";
  return unread === 1 ? "Notificaciones, 1 sin leer" : `Notificaciones, ${unread} sin leer`;
}

/**
 * ¿Es un enlace interno de la app? ("/profe/clases/…"). Nada de otros sitios
 * ("//otro.cl", "https://…") para que un aviso nunca lleve fuera de Tiza.
 */
export function isInternalLink(link: string): boolean {
  return /^\/[^/\\]/.test(link) && link.length <= 300;
}
