import type { Metadata } from "next";
import { Suspense } from "react";

import { SignOutButton } from "@/components/auth/sign-out-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireSessionUser } from "@/lib/session";
import { listMyOrganizations } from "@/modules/identity/application/membership";
import { ROLE_AREAS } from "@/modules/identity/domain/role-home";

import { chooseOrganization } from "./actions";

export const metadata: Metadata = { title: "Elige un espacio · Tiza" };

async function OrganizationsPageContent() {
  const user = await requireSessionUser();
  const organizations = await listMyOrganizations(user.id);

  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 p-6">
      <h1 className="text-2xl font-semibold">Elige un espacio</h1>
      {organizations.length === 0 ? (
        <p className="text-muted-foreground">
          Todavía no perteneces a ningún espacio. Pide a tu academia que te envíe una invitación.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {organizations.map((org) => (
            <li key={org.id}>
              <Card>
                <CardHeader>
                  <CardTitle>
                    <h2 className="font-medium">{org.name}</h2>
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex items-center justify-between gap-2">
                  <span className="text-sm text-muted-foreground">
                    {org.roles.map((role) => ROLE_AREAS[role].label).join(" · ")}
                  </span>
                  <form action={chooseOrganization}>
                    <input type="hidden" name="organizationId" value={org.id} />
                    <Button type="submit">Entrar</Button>
                  </form>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <div>
        <SignOutButton />
      </div>
    </main>
  );
}

/** Cada página lee la sesión dentro de su propio Suspense (navegación instantánea). */
export default function OrganizationsPage() {
  return (
    <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
      <OrganizationsPageContent />
    </Suspense>
  );
}
