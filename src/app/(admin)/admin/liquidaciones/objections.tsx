"use client";

import { useActionState, useId } from "react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { formatDateTimeCL } from "@/lib/format";
import type { ObjectionRow } from "@/modules/payroll/application/queries";

import { answerObjectionAction } from "./actions";

const STATUS_LABEL: Record<ObjectionRow["status"], string> = {
  open: "Abierta",
  answered: "Respondida",
  resolved: "Resuelta",
};

function AnswerForm({ objection }: { objection: ObjectionRow }) {
  const [state, action, pending] = useActionState(answerObjectionAction, { status: "idle" });
  const id = useId();
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="objectionId" value={objection.id} />
      <Label htmlFor={id}>Respuesta a {objection.teacherName}</Label>
      <textarea
        id={id}
        name="response"
        minLength={5}
        maxLength={1000}
        required
        rows={2}
        className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-base md:text-sm focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:border-ring"
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          size="sm"
          variant="outline"
          name="resolve"
          value="0"
          disabled={pending}
        >
          Responder
        </Button>
        <Button type="submit" size="sm" name="resolve" value="1" disabled={pending}>
          Responder y resolver
        </Button>
      </div>
      {state.status === "error" && (
        <p role="alert" className="text-sm text-destructive">
          {state.message}
        </p>
      )}
      {state.status === "ok" && (
        <p role="status" className="text-sm text-muted-foreground">
          {state.message}
        </p>
      )}
    </form>
  );
}

/** Objeciones de los profes en el mes. Abiertas = la dueña no puede aprobar esa liquidación. */
export function Objections({ objections }: { objections: ObjectionRow[] }) {
  if (objections.length === 0) return null;
  return (
    <section className="flex flex-col gap-3" aria-labelledby="objections-title">
      <div>
        <h2 id="objections-title" className="font-medium">
          Objeciones
        </h2>
        <p className="text-sm text-muted-foreground">
          Mientras una objeción esté abierta, esa liquidación no se puede aprobar.
        </p>
      </div>
      <ul className="flex flex-col divide-y rounded-lg border">
        {objections.map((o) => (
          <li key={o.id} className="flex flex-col gap-2 p-3 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-medium">{o.teacherName}</span>
              <span className="text-muted-foreground">
                {STATUS_LABEL[o.status]} · {formatDateTimeCL(o.createdAt)}
              </span>
            </div>
            <p>{o.message}</p>
            {o.response && (
              <p className="border-l-2 pl-3 text-muted-foreground">Respuesta: {o.response}</p>
            )}
            {o.status !== "resolved" && <AnswerForm objection={o} />}
          </li>
        ))}
      </ul>
    </section>
  );
}
