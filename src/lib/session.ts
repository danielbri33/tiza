import "server-only";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { getAuth } from "@/lib/auth";

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  twoFactorEnabled: boolean;
  /** Id de la sesión actual (la cookie de demo se ata a ella). */
  sessionId: string;
};

/** Sesión actual (o null). Lee la cookie de Better Auth y la valida en la base. */
export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) return null;
  const { id, name, email, twoFactorEnabled } = session.user;
  return {
    id,
    name,
    email,
    twoFactorEnabled: twoFactorEnabled ?? false,
    sessionId: session.session.id,
  };
}

/** Exige sesión: si no hay, manda a /ingresar. */
export async function requireSessionUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect("/ingresar");
  return user;
}
