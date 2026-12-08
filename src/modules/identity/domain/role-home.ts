import type { Role } from "./permissions";

/** Panel de cada rol. Apoderados y alumnos comparten el área de familias. */
export const ROLE_AREAS = {
  owner: { path: "/dueno", label: "Dueño" },
  admin: { path: "/admin", label: "Administración" },
  teacher: { path: "/profe", label: "Profe" },
  guardian: { path: "/familia", label: "Familia" },
  student: { path: "/familia", label: "Familia" },
} as const satisfies Record<Role, { path: string; label: string }>;

/** Orden de jerarquía cuando alguien tiene varios roles. */
export const ROLE_PRIORITY: readonly Role[] = ["owner", "admin", "teacher", "guardian", "student"];

/** A qué panel va alguien al entrar: el de su rol de mayor jerarquía. */
export function roleHome(roles: readonly Role[]): string {
  const top = ROLE_PRIORITY.find((role) => roles.includes(role));
  return top ? ROLE_AREAS[top].path : "/espacios";
}

/** ¿Este rol exige 2FA? (dueño y admin, sección 2 de la SPEC) */
export function requiresTwoFactor(roles: readonly Role[]): boolean {
  return roles.includes("owner") || roles.includes("admin");
}

/** Nombre del rol para mostrar a las personas. */
export const ROLE_LABELS = {
  owner: "Dueño/a",
  admin: "Administración",
  teacher: "Profe",
  guardian: "Apoderado/a",
  student: "Alumno/a",
} as const satisfies Record<Role, string>;
