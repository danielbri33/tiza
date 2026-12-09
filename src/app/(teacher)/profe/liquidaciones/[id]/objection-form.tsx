"use client";

import { useActionState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

import { createObjectionAction, type ObjectionFormState } from "../actions";

/** Formulario para que el profe objete su liquidación. */
export function ObjectionForm({ runId }: { runId: string }) {
  const [state, action, pending] = useActionState<ObjectionFormState, FormData>(
    createObjectionAction,
    { status: "idle" },
  );
  return (
    <form action={action} className="flex flex-col gap-3 rounded-lg border p-4">
      <input type="hidden" name="runId" value={runId} />
      <div>
        <h2 className="font-medium">¿Algo no cuadra?</h2>
        <p className="text-sm text-muted-foreground">
          Cuéntale a la academia qué falta o sobra. Si la liquidación ya está aprobada, la
          corrección llega como ajuste el mes siguiente.
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="objection-message">Tu objeción</Label>
        <textarea
          id="objection-message"
          name="message"
          minLength={5}
          maxLength={1000}
          required
          rows={3}
          className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-base focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none md:text-sm"
        />
      </div>
      <div>
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Enviando…" : "Enviar objeción"}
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
