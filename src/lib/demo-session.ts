import "server-only";

import { cookies } from "next/headers";

import { demoMode } from "@/lib/env";

/** Cookie que marca una sesión abierta con los botones de la demo. */
export const DEMO_COOKIE = "tiza_demo";

/**
 * ¿Esta sesión se abrió con "Entrar como…"? La cookie guarda el id de ESA
 * sesión: si después alguien entra de verdad (otra sesión), ya no cuenta y
 * el 2FA vuelve a ser obligatorio. Fuera de DEMO_MODE, nunca.
 */
export async function isDemoSession(sessionId: string): Promise<boolean> {
  return demoMode() && (await cookies()).get(DEMO_COOKIE)?.value === sessionId;
}

/** Marca la sesión recién creada por la demo (solo en Server Actions). */
export async function markDemoSession(sessionId: string): Promise<void> {
  (await cookies()).set(DEMO_COOKIE, sessionId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
}
