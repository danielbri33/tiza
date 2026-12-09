"use client";

import { useActionState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

import { generateReportsAction, type ReportsFormState } from "./actions";

/** Botón para generar y enviar los reportes del mes (los que falten). */
export function GenerateForm({ period }: { period: string }) {
  const [state, action, pending] = useActionState<ReportsFormState, FormData>(
    generateReportsAction,
    { status: "idle" },
  );
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="period" value={period} />
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Generando…" : "Generar y enviar los que falten"}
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
