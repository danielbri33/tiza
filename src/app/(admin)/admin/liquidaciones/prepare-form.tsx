"use client";

import { useActionState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

import { type PayrollFormState, preparePayrollAction } from "./actions";

/** Botón para preparar o recalcular los borradores del mes. */
export function PrepareForm({ period, hasRuns }: { period: string; hasRuns: boolean }) {
  const [state, action, pending] = useActionState<PayrollFormState, FormData>(
    preparePayrollAction,
    { status: "idle" },
  );
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="period" value={period} />
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Calculando…" : hasRuns ? "Recalcular borradores" : "Preparar liquidaciones"}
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
