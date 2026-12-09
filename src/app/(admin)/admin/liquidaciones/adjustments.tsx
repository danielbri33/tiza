"use client";

import { useActionState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatCLP } from "@/lib/format";
import type { AdjustmentRow } from "@/modules/payroll/application/queries";

import { addAdjustmentAction, type PayrollFormState, removeAdjustmentAction } from "./actions";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-base md:text-sm " +
  "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:border-ring";

function Feedback({ state }: { state: PayrollFormState }) {
  if (state.status === "error") {
    return (
      <Alert variant="destructive" role="alert">
        <AlertDescription>{state.message}</AlertDescription>
      </Alert>
    );
  }
  if (state.status === "ok") {
    return (
      <p role="status" className="text-sm text-foreground">
        {state.message}
      </p>
    );
  }
  return null;
}

function RemoveButton({ adjustment }: { adjustment: AdjustmentRow }) {
  const [state, action, pending] = useActionState(removeAdjustmentAction, { status: "idle" });
  return (
    <form action={action} className="flex flex-col items-end gap-1">
      <input type="hidden" name="adjustmentId" value={adjustment.id} />
      <Button type="submit" size="sm" variant="ghost" disabled={pending}>
        {pending ? "Quitando…" : "Quitar"}
        <span className="sr-only">
          {" "}
          el ajuste de {formatCLP(adjustment.amount)} a {adjustment.teacherName}
        </span>
      </Button>
      {state.status === "error" && (
        <p role="alert" className="text-sm text-destructive">
          {state.message}
        </p>
      )}
    </form>
  );
}

/** Ajustes del mes (suma o descuento con motivo) y formulario para agregar uno. */
export function Adjustments({
  period,
  teachers,
  adjustments,
}: {
  period: string;
  teachers: { id: string; name: string }[];
  adjustments: AdjustmentRow[];
}) {
  const [state, action, pending] = useActionState<PayrollFormState, FormData>(addAdjustmentAction, {
    status: "idle",
  });
  return (
    <section className="flex flex-col gap-4" aria-labelledby="adjustments-title">
      <div>
        <h2 id="adjustments-title" className="font-medium">
          Ajustes
        </h2>
        <p className="text-sm text-muted-foreground">
          Montos extra o descuentos con su motivo. Solo entran en liquidaciones en borrador; para
          corregir una aprobada, carga el ajuste en el mes siguiente.
        </p>
      </div>

      {adjustments.length > 0 && (
        <ul className="flex flex-col divide-y rounded-lg border">
          {adjustments.map((a) => (
            <li key={a.id} className="flex flex-wrap items-start justify-between gap-2 p-3 text-sm">
              <div className="flex flex-col">
                <span className="font-medium">
                  {a.teacherName} · {a.amount > 0 ? "+" : "−"}
                  {formatCLP(Math.abs(a.amount))}
                </span>
                <span className="text-muted-foreground">
                  {a.reason} · cargado por {a.createdByName}
                </span>
              </div>
              {a.removable && <RemoveButton adjustment={a} />}
            </li>
          ))}
        </ul>
      )}

      <form action={action} className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2">
        <input type="hidden" name="period" value={period} />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="adj-teacher">Profe</Label>
          <select
            id="adj-teacher"
            name="teacherId"
            defaultValue=""
            className={selectClass}
            required
          >
            <option value="" disabled>
              Elige un profe
            </option>
            {teachers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="text-sm font-medium">Monto</legend>
          <div className="flex gap-2">
            <select
              name="sign"
              defaultValue="plus"
              className={`${selectClass} w-32`}
              aria-label="Tipo"
            >
              <option value="plus">Suma</option>
              <option value="minus">Descuenta</option>
            </select>
            <Input
              name="amount"
              inputMode="numeric"
              placeholder="21.000"
              aria-label="Monto en pesos"
              required
            />
          </div>
        </fieldset>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="adj-reason">Motivo</Label>
          <Input
            id="adj-reason"
            name="reason"
            minLength={5}
            placeholder="Reemplazo de la clase del martes 24"
            required
          />
        </div>
        <div className="sm:col-span-2">
          <Button type="submit" variant="outline" disabled={pending}>
            {pending ? "Guardando…" : "Agregar ajuste"}
          </Button>
        </div>
        <div className="sm:col-span-2">
          <Feedback state={state} />
        </div>
      </form>
    </section>
  );
}
