import type { Metadata } from "next";
import { Suspense } from "react";

import { AuthCard } from "@/components/auth/auth-card";
import { LoginForms } from "@/components/auth/login-forms";
import { googleEnabled } from "@/lib/env";
import { safeRedirect } from "@/lib/safe-redirect";

export const metadata: Metadata = { title: "Entrar · Tiza" };

export default function LoginPage({ searchParams }: PageProps<"/ingresar">) {
  return (
    <AuthCard title="Entrar a Tiza" description="Agenda, cobranza y seguimiento de tu academia.">
      <Suspense fallback={null}>
        <Forms searchParams={searchParams} />
      </Suspense>
    </AuthCard>
  );
}

async function Forms({ searchParams }: Pick<PageProps<"/ingresar">, "searchParams">) {
  const { desde } = await searchParams;
  return <LoginForms googleEnabled={googleEnabled()} redirectTo={safeRedirect(desde)} />;
}
