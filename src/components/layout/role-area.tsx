import Link from "next/link";
import { type ReactNode, Suspense } from "react";

import { SignOutButton } from "@/components/auth/sign-out-button";
import { requireMember } from "@/lib/current-member";
import type { Role } from "@/modules/identity/domain/permissions";
import { roleAreas } from "@/modules/identity/domain/role-home";

/**
 * Marco de un área por rol: valida sesión, espacio, rol y 2FA en el servidor
 * (requireMember) y muestra el encabezado. Úsalo en el layout de cada área.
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
  const areas = roleAreas(actor.roles);

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex flex-col">
            <span className="text-sm text-muted-foreground">Tiza</span>
            <span className="font-semibold">{organization.name}</span>
          </div>
          <nav aria-label="Áreas" className="flex flex-wrap items-center gap-3 text-sm">
            {areas.length > 1 &&
              areas.map((area) => (
                <Link
                  key={area.path}
                  href={area.path}
                  className="underline-offset-4 hover:underline"
                >
                  {area.label}
                </Link>
              ))}
            {organizations.length > 1 && (
              <Link href="/espacios" className="underline-offset-4 hover:underline">
                Cambiar espacio
              </Link>
            )}
            <Link href="/cuenta/seguridad" className="underline-offset-4 hover:underline">
              Seguridad
            </Link>
            <span className="text-muted-foreground">{user.name}</span>
            <SignOutButton />
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 p-4">{children}</main>
    </div>
  );
}
