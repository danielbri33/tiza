"use client";

import { useActionState, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { type SheetFormState, sheetAction } from "./actions";

/** Pegar el enlace de la planilla (y desconectarla). Solo la dueña. */
export function SheetForm({ current }: { current: string | null }) {
  const [state, action, pending] = useActionState<SheetFormState, FormData>(sheetAction, {
    status: "idle",
  });
  // Controlado: si el enlace no sirve, lo escrito no se pierde al enviar.
  const [value, setValue] = useState(current ?? "");
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor="sheet-url">Enlace de la planilla</Label>
        <Input
          id="sheet-url"
          name="url"
          type="url"
          inputMode="url"
          placeholder="https://docs.google.com/spreadsheets/d/…"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="h-10"
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" name="intent" value="connect" disabled={pending} className="h-10">
          {pending ? "Guardando…" : current ? "Cambiar planilla" : "Conectar planilla"}
        </Button>
        {current && (
          <Button
            type="submit"
            name="intent"
            value="disconnect"
            variant="outline"
            disabled={pending}
            className="h-10"
          >
            Desconectar
          </Button>
        )}
      </div>
      {state.status === "error" && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      )}
      {state.status === "ok" && (
        <p role="status" className="text-sm">
          {state.message}
        </p>
      )}
    </form>
  );
}
