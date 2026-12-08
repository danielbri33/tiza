import { redirect } from "next/navigation";
import { Suspense } from "react";

import { getCurrentMember } from "@/lib/current-member";
import { roleHome } from "@/modules/identity/domain/role-home";

/** Después de entrar: al panel del rol principal en el espacio activo. */
async function HomePageContent(): Promise<never> {
  const { actor } = await getCurrentMember();
  redirect(roleHome(actor.roles));
}

/** Cada página lee la sesión dentro de su propio Suspense (navegación instantánea). */
export default function HomePage() {
  return (
    <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
      <HomePageContent />
    </Suspense>
  );
}
