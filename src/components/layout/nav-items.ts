import type { Role } from "@/modules/identity/domain/permissions";

/** Íconos disponibles en el menú (se resuelven en el componente cliente). */
export type NavIcon =
  | "panel"
  | "admin"
  | "invite"
  | "groups"
  | "calendar"
  | "booking"
  | "attendance"
  | "billing"
  | "classes"
  | "availability"
  | "home"
  | "security"
  | "refunds"
  | "delinquency"
  | "payroll"
  | "materials"
  | "assignments"
  | "progress"
  | "reports"
  | "online"
  | "integrations"
  | "excel";

export type NavItem = { href: string; label: string; icon: NavIcon };
export type NavSection = { title: string; items: NavItem[] };

/**
 * Menú según los roles en el espacio activo. Cada fase agrega sus pantallas
 * aquí (calendario, grupos, cobranza…). El dueño ve también Administración.
 */
export function navSections(roles: readonly Role[]): NavSection[] {
  const sections: NavSection[] = [];
  const isOwner = roles.includes("owner");

  if (isOwner) {
    sections.push({
      title: "Dueño",
      items: [
        { href: "/dueno", label: "Panel", icon: "panel" },
        { href: "/dueno/pagos", label: "Pagos en línea", icon: "billing" },
      ],
    });
  }
  if (isOwner || roles.includes("admin")) {
    sections.push({
      title: "Administración",
      items: [
        { href: "/admin", label: "Resumen", icon: "admin" },
        { href: "/admin/calendario", label: "Calendario", icon: "calendar" },
        { href: "/admin/reservar", label: "Reservar", icon: "booking" },
        { href: "/admin/asistencia", label: "Asistencia", icon: "attendance" },
        { href: "/admin/cobros", label: "Cobros", icon: "billing" },
        { href: "/admin/morosidad", label: "Morosidad", icon: "delinquency" },
        { href: "/admin/devoluciones", label: "Devoluciones", icon: "refunds" },
        { href: "/admin/liquidaciones", label: "Liquidaciones", icon: "payroll" },
        { href: "/admin/reportes", label: "Reportes", icon: "reports" },
        { href: "/admin/grupos", label: "Grupos", icon: "groups" },
        { href: "/admin/invitaciones", label: "Invitaciones", icon: "invite" },
        { href: "/admin/integraciones", label: "Integraciones", icon: "integrations" },
        { href: "/admin/excel", label: "Excel", icon: "excel" },
      ],
    });
  }
  if (roles.includes("teacher")) {
    sections.push({
      title: "Profe",
      items: [
        { href: "/profe", label: "Mis clases", icon: "classes" },
        { href: "/profe/calendario", label: "Calendario", icon: "calendar" },
        { href: "/profe/disponibilidad", label: "Disponibilidad", icon: "availability" },
        { href: "/profe/clases-online", label: "Clases online", icon: "online" },
        { href: "/profe/tareas", label: "Tareas", icon: "assignments" },
        { href: "/profe/materiales", label: "Materiales", icon: "materials" },
        { href: "/profe/progreso", label: "Progreso", icon: "progress" },
        { href: "/profe/liquidaciones", label: "Liquidaciones", icon: "payroll" },
      ],
    });
  }
  if (roles.includes("guardian") || roles.includes("student")) {
    sections.push({
      title: "Familia",
      items: [
        { href: "/familia", label: "Inicio", icon: "home" },
        { href: "/familia/clases", label: "Clases", icon: "classes" },
        { href: "/familia/tareas", label: "Tareas", icon: "assignments" },
        { href: "/familia/materiales", label: "Materiales", icon: "materials" },
        { href: "/familia/progreso", label: "Progreso", icon: "progress" },
        // Los reportes mensuales los recibe el apoderado (el alumno no).
        ...(roles.includes("guardian")
          ? [{ href: "/familia/reportes", label: "Reportes", icon: "reports" as const }]
          : []),
        { href: "/familia/reservar", label: "Reservar", icon: "booking" },
        { href: "/familia/pagos", label: "Pagos", icon: "billing" },
      ],
    });
  }
  sections.push({
    title: "Cuenta",
    items: [{ href: "/cuenta/seguridad", label: "Seguridad", icon: "security" }],
  });
  return sections;
}

/** ¿El enlace corresponde a la página actual? (la raíz de un área solo si es exacta) */
export function isActive(href: string, pathname: string): boolean {
  if (pathname === href) return true;
  const isAreaRoot = href.split("/").filter(Boolean).length === 1;
  return !isAreaRoot && pathname.startsWith(`${href}/`);
}
