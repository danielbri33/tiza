"use client";

import { useActionState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { reportTransferAction, type TransferFormState } from "./actions";

/** "Pagué por transferencia": monto, fecha y número de operación. */
export function ReportTransferForm({
  studentId,
  today,
  instructions,
}: {
  studentId: string;
  /** "YYYY-MM-DD" en Chile: no se aceptan fechas futuras. */
  today: string;
  instructions: string | null;
}) {
  const [state, action, pending] = useActionState<TransferFormState, FormData>(
    reportTransferAction,
    { status: "idle" },
  );
  const id = (name: string) => `${name}-${studentId}`;
  return (
    <details className="rounded-md border p-3 [&_summary]:cursor-pointer">
      <summary className="font-medium">Pagué por transferencia</summary>
      <form action={action} className="mt-3 flex flex-col gap-3">
        {instructions && (
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">Datos para transferir: </span>
            {instructions}
          </p>
        )}
        <input type="hidden" name="studentId" value={studentId} />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={id("amount")}>Monto transferido</Label>
            <Input
              id={id("amount")}
              name="amount"
              inputMode="numeric"
              placeholder="85.000"
              required
              autoComplete="off"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={id("date")}>Fecha</Label>
            <Input
              id={id("date")}
              name="transferredOn"
              type="date"
              defaultValue={today}
              max={today}
              required
            />
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={id("reference")}>N.º de operación o comentario (opcional)</Label>
          <Input id={id("reference")} name="reference" maxLength={120} autoComplete="off" />
        </div>
        <div>
          <Button type="submit" variant="outline" disabled={pending}>
            {pending ? "Enviando…" : "Informar transferencia"}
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
    </details>
  );
}
