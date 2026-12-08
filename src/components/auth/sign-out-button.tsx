"use client";

import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";

/** Cierra la sesión y lleva a `redirectTo` (por defecto, a /ingresar). */
export function SignOutButton({ redirectTo = "/ingresar" }: { redirectTo?: string }) {
  const router = useRouter();
  return (
    <Button
      variant="outline"
      onClick={async () => {
        const { error } = await authClient.signOut();
        // Si falló, la sesión sigue abierta: no fingir que se cerró.
        if (error) return;
        router.push(redirectTo);
        router.refresh();
      }}
    >
      Cerrar sesión
    </Button>
  );
}
