/** Reglas del procesador del outbox (funciones puras). */

/** Intentos antes de dar un evento por fallido. */
export const OUTBOX_MAX_ATTEMPTS = 8;
/** Primera espera tras un error; se duplica en cada intento. */
export const OUTBOX_BASE_DELAY_MS = 60_000;
/** Techo de la espera entre intentos. */
export const OUTBOX_MAX_DELAY_MS = 60 * 60_000;
/** Mientras se procesa, el evento queda "arrendado" este tiempo. */
export const OUTBOX_LEASE_MS = 5 * 60_000;

export type RetryPlan = { status: "pending"; nextAttemptAt: Date } | { status: "failed" };

/**
 * Qué hacer después de que falló el intento número `attempts` (1 = el primero):
 * esperar 1, 2, 4, 8… minutos (máximo 1 hora) o, al llegar al máximo de
 * intentos, dejarlo como fallido para que alguien lo revise.
 */
export function retryPlan(attempts: number, now: Date): RetryPlan {
  if (attempts >= OUTBOX_MAX_ATTEMPTS) return { status: "failed" };
  const exponent = Math.max(0, attempts - 1);
  const delay = Math.min(OUTBOX_BASE_DELAY_MS * 2 ** exponent, OUTBOX_MAX_DELAY_MS);
  return { status: "pending", nextAttemptAt: new Date(now.getTime() + delay) };
}

/** Texto del error para guardar (sin pasarse de largo). */
export function errorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.slice(0, 500) || "Error desconocido";
}
