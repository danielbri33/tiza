import type { Metadata } from "next";
import Link from "next/link";

import { SignOutButton } from "@/components/auth/sign-out-button";
import { requireSessionUser } from "@/lib/session";

export const metadata: Metadata = { title: "Inicio · Tiza" };

// Paso provisorio: en el paso 6 /inicio redirige al panel según el rol.
export default async function HomePage() {
  const user = await requireSessionUser();
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 p-6">
      <h1 className="text-2xl font-semibold">Hola, {user.name}</h1>
      <Link href="/cuenta/seguridad" className="underline">
        Seguridad de la cuenta
      </Link>
      <div>
        <SignOutButton />
      </div>
    </main>
  );
}
