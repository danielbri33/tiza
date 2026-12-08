import "server-only";

import { cookies } from "next/headers";

import { demoMode } from "@/lib/env";

/** Cookie que marca una sesión abierta con los botones de la demo (paso 9). */
export const DEMO_COOKIE = "tiza_demo";

/** ¿Sesión de demo? Solo cuenta si DEMO_MODE=true en el servidor. */
export async function isDemoSession(): Promise<boolean> {
  return demoMode() && (await cookies()).get(DEMO_COOKIE)?.value === "1";
}
