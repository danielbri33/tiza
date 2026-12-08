"use client";

import { useActionState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

import { type ChargeFormState, generateChargesAction } from "./actions";

export function ChargeMonthForm({ period, label }: { period: string; label: string }) {
  const [state, action, pending] = useActionState<ChargeFormState, FormData>(
    generateChargesAction,
    { status: "idle" },
  );
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="period" value={period} />
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Generando…" : `Generar cargos de ${label}`}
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
