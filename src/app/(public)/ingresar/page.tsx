import type { Metadata } from "next";
import { Suspense } from "react";

import { AuthCard } from "@/components/auth/auth-card";
import { DemoButtons } from "@/components/auth/demo-buttons";
import { LoginForms } from "@/components/auth/login-forms";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";
import { demoMode, googleEnabled } from "@/lib/env";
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
  const { desde, pestana, enlace } = await searchParams;
  return (
    <div className="flex flex-col gap-4">
      {enlace === "enviado" && (
        <Alert role="status">
          <AlertDescription>
            ¡Tu cuenta está lista! Te enviamos un enlace para entrar a tu correo. Vence en 15
            minutos; si vence, pide otro aquí abajo en «Familias».
          </AlertDescription>
        </Alert>
      )}
      <LoginForms
        googleEnabled={googleEnabled()}
        redirectTo={safeRedirect(desde)}
        defaultTab={pestana === "familias" || enlace === "enviado" ? "familias" : "personal"}
      />
      {demoMode() && (
        <>
          <Separator />
          <DemoButtons />
        </>
      )}
    </div>
  );
}
