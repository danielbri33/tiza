import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { TwoFactorSetup } from "@/components/auth/two-factor-setup";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { requireSessionUser } from "@/lib/session";

export const metadata: Metadata = { title: "Seguridad · Tiza" };

async function SecurityPageContent({
  searchParams,
}: Pick<PageProps<"/cuenta/seguridad">, "searchParams">) {
  const user = await requireSessionUser();
  const { obligatorio } = await searchParams;

  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 p-6">
      <h1 className="text-2xl font-semibold">Verificación en dos pasos</h1>
      {obligatorio === "1" && !user.twoFactorEnabled && (
        <Alert role="alert">
          <AlertDescription>
            Como dueño o administrador, necesitas activar la verificación en dos pasos antes de
            continuar.
          </AlertDescription>
        </Alert>
      )}
      <TwoFactorSetup enabled={user.twoFactorEnabled} />
      <Link href="/inicio" className="text-sm underline">
        {user.twoFactorEnabled ? "Ir a mi panel" : "Volver"}
      </Link>
    </main>
  );
}

/** Cada página lee la sesión dentro de su propio Suspense (navegación instantánea). */
export default function SecurityPage({ searchParams }: PageProps<"/cuenta/seguridad">) {
  return (
    <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
      <SecurityPageContent searchParams={searchParams} />
    </Suspense>
  );
}
