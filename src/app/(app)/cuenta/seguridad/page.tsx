import type { Metadata } from "next";
import Link from "next/link";

import { TwoFactorSetup } from "@/components/auth/two-factor-setup";
import { requireSessionUser } from "@/lib/session";

export const metadata: Metadata = { title: "Seguridad · Tiza" };

export default async function SecurityPage() {
  const user = await requireSessionUser();
  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 p-6">
      <h1 className="text-2xl font-semibold">Verificación en dos pasos</h1>
      <TwoFactorSetup enabled={user.twoFactorEnabled} />
      <Link href="/inicio" className="text-sm underline">
        Volver
      </Link>
    </main>
  );
}
