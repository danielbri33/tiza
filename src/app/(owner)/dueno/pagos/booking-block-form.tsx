"use client";

import { useActionState, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { type CredentialsFormState, saveBookingBlockAction } from "./actions";

/** Bloqueo opcional de reservas por deuda vencida (SPEC: más de N días). */
export function BookingBlockForm({ days }: { days: number | null }) {
  const [state, action, pending] = useActionState<CredentialsFormState, FormData>(
    saveBookingBlockAction,
    { status: "idle" },
  );
  const [enabled, setEnabled] = useState(days !== null);
  return (
    <form action={action} className="flex flex-col gap-4 rounded-lg border p-4">
      <div>
        <h2 className="font-medium">Reservas con deuda</h2>
        <p className="text-sm text-muted-foreground">
          Las familias con pagos vencidos hace más de estos días no pueden reservar clases nuevas.
          La academia sí puede reservar por ellas.
        </p>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="enabled"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          className="size-4"
        />
        Bloquear reservas por deuda
      </label>
      {enabled && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="block-days">Días de atraso permitidos</Label>
          <Input
            id="block-days"
            name="days"
            type="number"
            min={1}
            max={365}
            defaultValue={days ?? 15}
            className="w-28"
            required
          />
        </div>
      )}
      <div>
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Guardando…" : "Guardar"}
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
