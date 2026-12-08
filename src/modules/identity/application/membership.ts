import type { PrismaClient } from "@/generated/prisma/client";
import { withOrg, withUser } from "@/lib/db";

import type { Actor, Role } from "../domain/permissions";
import { ROLE_PRIORITY } from "../domain/role-home";

export type MyOrganization = {
  id: string;
  slug: string;
  name: string;
  roles: Role[];
};

/**
 * Espacios donde la persona tiene alguna membresía, con sus roles.
 * Funciona sin espacio activo gracias a la política own_memberships (RLS).
 */
export async function listMyOrganizations(
  userId: string,
  client?: PrismaClient,
): Promise<MyOrganization[]> {
  const memberships = await withUser(
    userId,
    (tx) =>
      tx.membership.findMany({
        where: { userId },
        select: { role: true, organization: { select: { id: true, slug: true, name: true } } },
      }),
    client,
  );

  const byOrg = new Map<string, MyOrganization>();
  for (const { role, organization } of memberships) {
    const entry = byOrg.get(organization.id) ?? { ...organization, roles: [] };
    entry.roles.push(role);
    byOrg.set(organization.id, entry);
  }
  return [...byOrg.values()]
    .map((org) => ({ ...org, roles: sortRoles(org.roles) }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}

export function sortRoles(roles: readonly Role[]): Role[] {
  return [...new Set(roles)].sort((a, b) => ROLE_PRIORITY.indexOf(a) - ROLE_PRIORITY.indexOf(b));
}

export type Member = {
  organization: { id: string; slug: string; name: string };
  actor: Actor;
};

/**
 * Arma el Actor de can(): roles de la persona en el espacio y sus vínculos
 * (alumnos del profe, pupilos del apoderado, si el alumno es menor).
 * Devuelve null si no es miembro de ese espacio.
 */
export async function loadMember(
  userId: string,
  orgId: string,
  client?: PrismaClient,
): Promise<Member | null> {
  return withOrg(
    orgId,
    async (tx) => {
      const organization = await tx.organization.findUnique({
        where: { id: orgId },
        select: { id: true, slug: true, name: true },
      });
      // Filtrar por espacio es obligatorio: con app.user_id fijado, la política
      // own_memberships también deja ver las membresías de OTROS espacios.
      const memberships = await tx.membership.findMany({
        where: { userId, organizationId: orgId },
        select: { role: true },
      });
      if (!organization || memberships.length === 0) return null;

      const roles = sortRoles(memberships.map((m) => m.role));
      const actor: Actor = { userId, roles };

      if (roles.includes("teacher")) {
        const teacher = await tx.teacher.findUnique({
          where: { organizationId_userId: { organizationId: orgId, userId } },
          select: { id: true },
        });
        if (teacher) {
          actor.teacherId = teacher.id;
          // "Sus alumnos": inscritos en sus grupos o asistentes a sus clases.
          const students = await tx.student.findMany({
            where: {
              OR: [
                { enrollments: { some: { group: { teacherId: teacher.id } } } },
                { attendances: { some: { lesson: { teacherId: teacher.id } } } },
              ],
            },
            select: { id: true },
          });
          actor.teacherStudentIds = students.map((s) => s.id);
        }
      }

      if (roles.includes("guardian")) {
        const guardian = await tx.guardian.findUnique({
          where: { organizationId_userId: { organizationId: orgId, userId } },
          select: { students: { select: { studentId: true } } },
        });
        actor.guardianStudentIds = guardian?.students.map((s) => s.studentId) ?? [];
      }

      if (roles.includes("student")) {
        const student = await tx.student.findUnique({
          where: { organizationId_userId: { organizationId: orgId, userId } },
          select: { id: true, isMinor: true },
        });
        if (student) {
          actor.studentId = student.id;
          actor.studentIsMinor = student.isMinor;
        }
      }

      return { organization, actor };
    },
    { client, userId },
  );
}
