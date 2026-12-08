"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";

export function TwoFactorVerifyForm({ redirectTo }: { redirectTo: string }) {
  const router = useRouter();
  const [useBackup, setUseBackup] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const code = String(form.get("code")).trim();
    const trustDevice = form.get("trust") === "on";
    setPending(true);
    setError(null);

    const { error } = useBackup
      ? await authClient.twoFactor.verifyBackupCode({ code, trustDevice })
      : await authClient.twoFactor.verifyTotp({ code, trustDevice });
    setPending(false);

    if (error) {
      setError(
        error.status === 429
          ? "Demasiados intentos. Espera un minuto."
          : "Código incorrecto. Revisa que la hora de tu teléfono esté bien.",
      );
      return;
    }
    router.push(redirectTo);
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="code">
          {useBackup ? "Código de respaldo" : "Código de 6 dígitos de tu app"}
        </Label>
        <Input
          id="code"
          name="code"
          autoComplete="one-time-code"
          inputMode={useBackup ? "text" : "numeric"}
          pattern={useBackup ? undefined : "[0-9]{6}"}
          required
          autoFocus
        />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="trust" className="size-4" />
        Confiar en este dispositivo por 30 días
      </label>
      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Button type="submit" disabled={pending}>
        {pending ? "Verificando…" : "Verificar"}
      </Button>
      <Button type="button" variant="link" onClick={() => setUseBackup((value) => !value)}>
        {useBackup ? "Usar el código de la app" : "Perdí mi teléfono: usar un código de respaldo"}
      </Button>
    </form>
  );
}
