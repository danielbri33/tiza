import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import {
  listMyOrganizations,
  loadMember,
  type Member,
  type MyOrganization,
} from "@/modules/identity/application/membership";
import type { Role } from "@/modules/identity/domain/permissions";
import { requiresTwoFactor, roleHome } from "@/modules/identity/domain/role-home";
import { isDemoSession } from "@/lib/demo-session";
import { requireSessionUser, type SessionUser } from "@/lib/session";

/** Cookie con el espacio elegido. Se revisa contra las membresías en cada petición. */
export const ACTIVE_ORG_COOKIE = "tiza_org";

/**
 * Guarda el espacio elegido. Solo usar en Server Actions y después de
 * comprobar que la persona es miembro (igual se revisa en cada petición).
 */
export async function setActiveOrganization(organizationId: string): Promise<void> {
  (await cookies()).set(ACTIVE_ORG_COOKIE, organizationId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}

export type CurrentMember = Member & {
  user: SessionUser;
  organizations: MyOrganization[];
};

/**
 * Persona con sesión + espacio activo + su Actor para can().
 * - Si la cookie apunta a un espacio donde ya no es miembro, se ignora.
 * - Con un solo espacio, se usa ese. Con varios y sin elegir, va a /espacios.
 * `cache` evita repetir las consultas si layout y página la llaman.
 */
export const getCurrentMember = cache(async (): Promise<CurrentMember> => {
  const user = await requireSessionUser();
  const organizations = await listMyOrganizations(user.id);
  if (organizations.length === 0) redirect("/espacios");

  const chosenId = (await cookies()).get(ACTIVE_ORG_COOKIE)?.value;
  const active =
    organizations.find((org) => org.id === chosenId) ??
    (organizations.length === 1 ? organizations[0] : undefined);
  if (!active) redirect("/espacios");

  const member = await loadMember(user.id, active.id);
  if (!member) redirect("/espacios");

  return { ...member, user, organizations };
});

/**
 * Exige ser miembro con alguno de `roles` en el espacio activo.
 * Dueño y admin además deben tener 2FA activado (salvo en la demo).
 */
export async function requireMember(roles: readonly Role[]): Promise<CurrentMember> {
  const current = await getCurrentMember();
  const myRoles = current.actor.roles;

  if (
    requiresTwoFactor(myRoles) &&
    !current.user.twoFactorEnabled &&
    !(await isDemoSession(current.user.sessionId))
  ) {
    redirect("/cuenta/seguridad?obligatorio=1");
  }
  if (!myRoles.some((role) => roles.includes(role))) {
    redirect(roleHome(myRoles));
  }
  return current;
}
