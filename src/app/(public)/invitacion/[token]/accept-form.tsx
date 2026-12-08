"use client";

import { useActionState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { acceptAction, type AcceptState } from "./actions";

type Props = {
  token: string;
  /** Crear cuenta: pide nombre (y contraseña si es personal). */
  newAccount: null | { needsPassword: boolean };
  /** Nombre del pupilo menor: pide el consentimiento de datos. */
  minorStudentName: string | null;
  consentText: string;
  submitLabel: string;
};

export function AcceptForm({
  token,
  newAccount,
  minorStudentName,
  consentText,
  submitLabel,
}: Props) {
  const [state, action, pending] = useActionState<AcceptState, FormData>(acceptAction, {
    status: "idle",
  });

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />

      {newAccount && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="accept-name">Tu nombre y apellido</Label>
          <Input id="accept-name" name="name" autoComplete="name" required maxLength={120} />
        </div>
      )}

      {newAccount?.needsPassword && (
        <>
          <div className="flex flex-col gap-2">
            <Label htmlFor="accept-password">Crea una contraseña</Label>
            <Input
              id="accept-password"
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={10}
              maxLength={128}
              required
              aria-describedby="accept-password-help"
            />
            <p id="accept-password-help" className="text-sm text-muted-foreground">
              Al menos 10 caracteres. Una frase larga es más segura que una clave corta.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="accept-password-confirm">Repite la contraseña</Label>
            <Input
              id="accept-password-confirm"
              name="passwordConfirm"
              type="password"
              autoComplete="new-password"
              minLength={10}
              maxLength={128}
              required
            />
          </div>
        </>
      )}

      {minorStudentName && (
        <fieldset className="flex flex-col gap-2 rounded-md border p-3">
          <legend className="px-1 text-sm font-medium">
            Consentimiento de datos de {minorStudentName}
          </legend>
          <p className="text-sm text-muted-foreground">{consentText}</p>
          <div className="flex items-start gap-2 text-sm">
            <input
              id="accept-consent"
              type="checkbox"
              name="consent"
              required
              className="mt-1 size-4"
            />
            <label htmlFor="accept-consent">Doy mi consentimiento como apoderado/a.</label>
          </div>
        </fieldset>
      )}

      {state.status === "error" && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      )}

      <Button type="submit" disabled={pending}>
        {pending ? "Un momento…" : submitLabel}
      </Button>
    </form>
  );
}
