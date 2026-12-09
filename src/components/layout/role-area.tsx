import Link from "next/link";
import { type ReactNode, Suspense } from "react";

import { SignOutButton } from "@/components/auth/sign-out-button";
import { requireMember } from "@/lib/current-member";
import { isDemoSession } from "@/lib/demo-session";
import { ROLE_LABELS } from "@/modules/identity/domain/role-home";
import type { Role } from "@/modules/identity/domain/permissions";

import {
  NotificationBell,
  NotificationBellFallback,
} from "@/components/notifications/notification-bell";

import { BottomNav, SidebarNav } from "./app-nav";
import { Logo } from "./logo";
import { navSections } from "./nav-items";

/**
 * Marco de un área por rol: valida sesión, espacio, rol y 2FA en el servidor
 * (requireMember) y dibuja el menú. Úsalo en el layout de cada área.
 */
export function RoleArea({ roles, children }: { roles: readonly Role[]; children: ReactNode }) {
  return (
    <Suspense fallback={<p className="p-6 text-muted-foreground">Cargando…</p>}>
      <GuardedShell roles={roles}>{children}</GuardedShell>
    </Suspense>
  );
}

async function GuardedShell({ roles, children }: { roles: readonly Role[]; children: ReactNode }) {
  const { organization, organizations, actor, user } = await requireMember(roles);
  const sections = navSections(actor.roles);
  const demo = await isDemoSession(user.sessionId);

  return (
    <div className="flex min-h-dvh flex-col">
      {demo && (
        <p className="bg-primary px-4 py-1.5 text-center text-sm text-primary-foreground">
          Demo: los datos se reinician cada noche.
        </p>
      )}
      <div className="flex flex-1">
        <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-6 overflow-y-auto border-r bg-sidebar p-4 text-sidebar-foreground md:flex">
          <div className="flex items-center justify-between gap-2">
            <Logo href="/inicio" />
            <Suspense fallback={<NotificationBellFallback />}>
              <NotificationBell organizationId={organization.id} actor={actor} />
            </Suspense>
          </div>
          <OrgSwitcher name={organization.name} canSwitch={organizations.length > 1} />
          <SidebarNav sections={sections} />
          <div className="mt-auto flex flex-col gap-2 border-t pt-4">
            <p className="truncate text-sm font-medium">{user.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {actor.roles.map((r) => ROLE_LABELS[r]).join(" · ")}
            </p>
            <SignOutButton />
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center justify-between gap-3 border-b px-4 py-3 md:hidden">
            <div className="flex min-w-0 flex-col">
              <Logo href="/inicio" />
              <span className="truncate text-xs text-muted-foreground">{organization.name}</span>
            </div>
            <div className="flex items-center gap-2">
              <Suspense fallback={<NotificationBellFallback />}>
                <NotificationBell organizationId={organization.id} actor={actor} />
              </Suspense>
              {organizations.length > 1 && (
                <Link href="/espacios" className="text-sm underline underline-offset-4">
                  Cambiar
                </Link>
              )}
              <SignOutButton />
            </div>
          </header>
          <main className="mx-auto w-full max-w-5xl flex-1 p-4 pb-24 md:p-8">{children}</main>
        </div>
      </div>
      <BottomNav sections={sections} />
    </div>
  );
}

function OrgSwitcher({ name, canSwitch }: { name: string; canSwitch: boolean }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-md border bg-background px-3 py-2">
      <span className="text-xs text-muted-foreground">Espacio</span>
      <span className="truncate text-sm font-medium">{name}</span>
      {canSwitch && (
        <Link href="/espacios" className="text-xs text-primary underline underline-offset-4">
          Cambiar espacio
        </Link>
      )}
    </div>
  );
}
