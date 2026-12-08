"use client";

import { Plus, Trash2 } from "lucide-react";
import { useActionState, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { type FormState, saveRulesAction } from "./availability-actions";

export const WEEKDAYS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

type Rule = { weekday: number; startLocal: string; endLocal: string };

/** Editor del horario semanal: bloques por día, se guarda todo junto. */
export function WeeklyRulesEditor({ teacherId, initial }: { teacherId: string; initial: Rule[] }) {
  const [rules, setRules] = useState<Rule[]>(initial);
  const [state, action, pending] = useActionState<FormState, FormData>(saveRulesAction, {
    status: "idle",
  });

  const update = (index: number, patch: Partial<Rule>) =>
    setRules((list) => list.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  const remove = (index: number) => setRules((list) => list.filter((_, i) => i !== index));
  const add = (weekday: number) =>
    setRules((list) => [...list, { weekday, startLocal: "15:00", endLocal: "19:00" }]);

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="teacherId" value={teacherId} />
      <input type="hidden" name="rules" value={JSON.stringify(rules)} />

      <ul className="flex flex-col divide-y rounded-lg border">
        {WEEKDAYS.map((label, weekday) => {
          const blocks = rules
            .map((rule, index) => ({ rule, index }))
            .filter(({ rule }) => rule.weekday === weekday);
          return (
            <li key={label} className="flex flex-col gap-2 p-3 md:flex-row md:items-start">
              <span className="w-24 shrink-0 pt-1.5 text-sm font-medium">{label}</span>
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                {blocks.length === 0 && (
                  <span className="pt-1.5 text-sm text-muted-foreground">Sin clases</span>
                )}
                {blocks.map(({ rule, index }) => (
                  <div key={index} className="flex flex-wrap items-center gap-2">
                    <Input
                      type="time"
                      aria-label={`${label}: desde`}
                      value={rule.startLocal}
                      onChange={(e) => update(index, { startLocal: e.target.value })}
                      className="w-28"
                      required
                    />
                    <span aria-hidden className="text-muted-foreground">
                      –
                    </span>
                    <Input
                      type="time"
                      aria-label={`${label}: hasta`}
                      value={rule.endLocal}
                      onChange={(e) => update(index, { endLocal: e.target.value })}
                      className="w-28"
                      required
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Quitar bloque del ${label.toLowerCase()}`}
                      onClick={() => remove(index)}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                ))}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="self-start"
                onClick={() => add(weekday)}
                aria-label={`Agregar bloque el ${label.toLowerCase()}`}
              >
                <Plus aria-hidden /> Bloque
              </Button>
            </li>
          );
        })}
      </ul>

      {state.status === "error" && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      )}
      {state.status === "saved" && (
        <p role="status" className="text-sm text-primary">
          Horario guardado.
        </p>
      )}
      <Button type="submit" disabled={pending} className="self-start">
        {pending ? "Guardando…" : "Guardar horario"}
      </Button>
    </form>
  );
}
