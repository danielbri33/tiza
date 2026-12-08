"use client";

import { useActionState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

import { type PayFormState, payBalanceAction } from "./actions";

export function PayBalanceForm({ studentId, label }: { studentId: string; label: string }) {
  const [state, action, pending] = useActionState<PayFormState, FormData>(payBalanceAction, {
    status: "idle",
  });
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="studentId" value={studentId} />
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Abriendo Mercado Pago…" : label}
        </Button>
      </div>
      {state.status === "error" && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      )}
    </form>
  );
}
