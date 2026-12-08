"use client";

import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import { type FormEvent, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";

type Step =
  | { kind: "password" }
  | { kind: "scan"; qrDataUrl: string; secret: string; backupCodes: string[] }
  | { kind: "done"; backupCodes: string[] };

/**
 * Activar 2FA en 3 pasos: confirmar contraseña → escanear QR y escribir el
 * código (así sabemos que la app quedó bien) → guardar códigos de respaldo.
 */
export function TwoFactorSetup({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [step, setStep] = useState<Step>({ kind: "password" });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (enabled && step.kind !== "done") {
    return (
      <Alert role="status">
        <AlertDescription>La verificación en dos pasos está activada.</AlertDescription>
      </Alert>
    );
  }

  async function onPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get("password"));
    setPending(true);
    setError(null);
    const { data, error } = await authClient.twoFactor.enable({ password });
    setPending(false);
    // Usamos TOTP (app de autenticación), no códigos por correo.
    if (error || !data || data.method !== "totp") {
      setError("Contraseña incorrecta.");
      return;
    }
    const secret = new URL(data.totpURI).searchParams.get("secret") ?? "";
    const qrDataUrl = await QRCode.toDataURL(data.totpURI, { margin: 1, width: 200 });
    setStep({ kind: "scan", qrDataUrl, secret, backupCodes: data.backupCodes });
  }

  async function onCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step.kind !== "scan") return;
    const code = String(new FormData(event.currentTarget).get("code")).trim();
    setPending(true);
    setError(null);
    const { error } = await authClient.twoFactor.verifyTotp({ code });
    setPending(false);
    if (error) {
      setError("Código incorrecto. Prueba con el siguiente que muestre tu app.");
      return;
    }
    setStep({ kind: "done", backupCodes: step.backupCodes });
    router.refresh();
  }

  if (step.kind === "password") {
    return (
      <form onSubmit={onPassword} className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          Además de tu contraseña, al entrar te pediremos un código de una app de autenticación. Es
          obligatorio para dueños y administradores.
        </p>
        <div className="flex flex-col gap-2">
          <Label htmlFor="password">Confirma tu contraseña</Label>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </div>
        {error && <ErrorAlert message={error} />}
        <Button type="submit" disabled={pending}>
          Continuar
        </Button>
      </form>
    );
  }

  if (step.kind === "scan") {
    return (
      <form onSubmit={onCode} className="flex flex-col gap-4">
        <p className="text-sm">1. Escanea este código con tu app de autenticación.</p>
        {/* eslint-disable-next-line @next/next/no-img-element -- QR generado en el navegador */}
        <img
          src={step.qrDataUrl}
          alt="Código QR para configurar la app de autenticación"
          width={200}
          height={200}
          className="self-center rounded-md border"
        />
        <p className="text-sm text-muted-foreground">
          ¿No puedes escanear? Escribe esta clave en la app: <strong>{step.secret}</strong>
        </p>
        <div className="flex flex-col gap-2">
          <Label htmlFor="code">2. Escribe el código de 6 dígitos que aparece</Label>
          <Input
            id="code"
            name="code"
            inputMode="numeric"
            pattern="[0-9]{6}"
            autoComplete="one-time-code"
            required
          />
        </div>
        {error && <ErrorAlert message={error} />}
        <Button type="submit" disabled={pending}>
          Activar
        </Button>
      </form>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Alert role="status">
        <AlertDescription>Listo: la verificación en dos pasos quedó activada.</AlertDescription>
      </Alert>
      <p className="text-sm">
        Guarda estos códigos de respaldo en un lugar seguro. Cada uno sirve una vez si pierdes tu
        teléfono. No los volveremos a mostrar.
      </p>
      <ul className="grid grid-cols-2 gap-2 rounded-md border p-3 text-sm">
        {step.backupCodes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
    </div>
  );
}

function ErrorAlert({ message }: { message: string }) {
  return (
    <Alert variant="destructive" role="alert">
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}
