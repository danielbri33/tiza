import { Suspense } from "react";

import { requireSessionUser } from "@/lib/session";

/**
 * Páginas comunes con sesión (inicio, cuenta). La sesión se valida en la
 * base en cada petición; proxy.ts solo hace una revisión rápida de la cookie.
 */
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <Suspense fallback={<p className="p-6 text-muted-foreground">Cargando…</p>}>
      <RequireSession>{children}</RequireSession>
    </Suspense>
  );
}

async function RequireSession({ children }: { children: React.ReactNode }) {
  await requireSessionUser();
  return children;
}
