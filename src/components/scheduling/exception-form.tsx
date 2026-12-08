"use client";

import { useActionState, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { addExceptionAction, type FormState } from "./availability-actions";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-base md:text-sm " +
  "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:border-ring";

/** Agrega un bloqueo (no puedo) u horas extra (puedo además) en una fecha. */
export function ExceptionForm({ teacherId }: { teacherId: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(addExceptionAction, {
    status: "idle",
  });
  const [allDay, setAllDay] = useState(true);

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="teacherId" value={teacherId} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="exception-kind">Tipo</Label>
          <select
            id="exception-kind"
            name="kind"
            defaultValue="unavailable"
            className={selectClass}
          >
            <option value="unavailable">No puedo (bloquear)</option>
            <option value="extra">Puedo además (horas extra)</option>
          </select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="exception-date">Fecha</Label>
          <Input id="exception-date" name="date" type="date" required />
        </div>
      </div>

      <div className="flex items-center gap-2 text-sm">
        <input
          id="exception-all-day"
          type="checkbox"
          name="allDay"
          checked={allDay}
          onChange={(e) => setAllDay(e.target.checked)}
          className="size-4"
        />
        <label htmlFor="exception-all-day">Todo el día</label>
      </div>

      {!allDay && (
        <div className="grid grid-cols-2 gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="exception-start">Desde</Label>
            <Input id="exception-start" name="startLocal" type="time" required />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="exception-end">Hasta</Label>
            <Input id="exception-end" name="endLocal" type="time" required />
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <Label htmlFor="exception-reason">Motivo (opcional)</Label>
        <Input
          id="exception-reason"
          name="reason"
          maxLength={200}
          placeholder="Ej. trámite, vacaciones"
        />
      </div>

      {state.status === "error" && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      )}
      {state.status === "saved" && (
        <p role="status" className="text-sm text-primary">
          Excepción agregada.
        </p>
      )}
      <Button type="submit" disabled={pending} className="self-start">
        {pending ? "Agregando…" : "Agregar excepción"}
      </Button>
    </form>
  );
}
