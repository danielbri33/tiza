"use client";

import { useActionState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { formatCLP } from "@/lib/format";

import { type ChargeFormState, sellPackageAction } from "./actions";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-base md:text-sm " +
  "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:border-ring";

type Props = {
  students: { id: string; name: string }[];
  packages: {
    id: string;
    name: string;
    price: number;
    creditsMinutes: number;
    validityDays: number;
  }[];
};

export function SellPackageForm({ students, packages }: Props) {
  const [state, action, pending] = useActionState<ChargeFormState, FormData>(sellPackageAction, {
    status: "idle",
  });
  if (packages.length === 0) {
    return <p className="text-sm text-muted-foreground">Este espacio no tiene paquetes.</p>;
  }
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="sp-student">Alumno/a</Label>
          <select id="sp-student" name="studentId" defaultValue="" className={selectClass} required>
            <option value="" disabled>
              Elige al alumno/a
            </option>
            {students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="sp-plan">Paquete</Label>
          <select id="sp-plan" name="planId" defaultValue="" className={selectClass} required>
            <option value="" disabled>
              Elige un paquete
            </option>
            {packages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {formatCLP(p.price)} · vence en {p.validityDays} días
              </option>
            ))}
          </select>
        </div>
      </div>
      <div>
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Cargando…" : "Cargar paquete"}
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
