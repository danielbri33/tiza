"use client";

import { useActionState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { type CredentialsFormState, saveCredentialsAction } from "./actions";

export function CredentialsForm({ configured }: { configured: boolean }) {
  const [state, action, pending] = useActionState<CredentialsFormState, FormData>(
    saveCredentialsAction,
    { status: "idle" },
  );
  return (
    <form action={action} className="flex max-w-xl flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="mp-token">Access Token</Label>
        <Input
          id="mp-token"
          name="accessToken"
          type="password"
          autoComplete="off"
          spellCheck={false}
          required
          aria-describedby="mp-token-help"
        />
        <p id="mp-token-help" className="text-sm text-muted-foreground">
          En Mercado Pago: Tus integraciones → tu aplicación → Credenciales.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="mp-secret">Clave secreta de Webhooks</Label>
        <Input
          id="mp-secret"
          name="webhookSecret"
          type="password"
          autoComplete="off"
          spellCheck={false}
          required
          aria-describedby="mp-secret-help"
        />
        <p id="mp-secret-help" className="text-sm text-muted-foreground">
          En Webhooks → Configurar notificaciones, después de guardar la URL de abajo.
        </p>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="liveMode" className="size-4 accent-primary" />
        Son credenciales de producción (cobros reales)
      </label>
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Guardando…" : configured ? "Reemplazar credenciales" : "Guardar credenciales"}
        </Button>
      </div>
      {state.status === "error" && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      )}
      {state.status === "ok" && (
        <p role="status" className="text-sm text-foreground">
          {state.message}
        </p>
      )}
    </form>
  );
}
