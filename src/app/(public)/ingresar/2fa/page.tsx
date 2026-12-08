import type { Metadata } from "next";
import { Suspense } from "react";

import { AuthCard } from "@/components/auth/auth-card";
import { TwoFactorVerifyForm } from "@/components/auth/two-factor-verify-form";
import { safeRedirect } from "@/lib/safe-redirect";

export const metadata: Metadata = { title: "Verificación en dos pasos · Tiza" };

export default function TwoFactorPage({ searchParams }: PageProps<"/ingresar/2fa">) {
  return (
    <AuthCard
      title="Verificación en dos pasos"
      description="Abre tu app de autenticación (Google Authenticator, 1Password, etc.)."
    >
      <Suspense fallback={null}>
        <Form searchParams={searchParams} />
      </Suspense>
    </AuthCard>
  );
}

async function Form({ searchParams }: Pick<PageProps<"/ingresar/2fa">, "searchParams">) {
  const { desde } = await searchParams;
  return <TwoFactorVerifyForm redirectTo={safeRedirect(desde)} />;
}
