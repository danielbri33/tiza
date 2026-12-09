"use client";

import { useActionState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { type ChargeFormState, reconcileTransferAction, rejectTransferAction } from "./actions";

const idle: ChargeFormState = { status: "idle" };

function Feedback({ state }: { state: ChargeFormState }) {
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

/** Conciliar (con el monto que llegó al banco) o rechazar (con motivo) una transferencia. */
export function TransferReview({
  paymentId,
  reportedAmount,
}: {
  paymentId: string;
  /** Monto informado por la familia, ya formateado sin signo ("45.000"). */
  reportedAmount: string;
}) {
  const [okState, reconcile, reconciling] = useActionState(reconcileTransferAction, idle);
  const [noState, reject, rejecting] = useActionState(rejectTransferAction, idle);
  const busy = reconciling || rejecting;
  return (
    <div className="flex flex-col gap-3">
      <form action={reconcile} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="paymentId" value={paymentId} />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`received-${paymentId}`}>Monto recibido en el banco</Label>
          <Input
            id={`received-${paymentId}`}
            name="receivedAmount"
            inputMode="numeric"
            defaultValue={reportedAmount}
            className="w-40"
            required
          />
        </div>
        <Button type="submit" disabled={busy}>
          {reconciling ? "Conciliando…" : "Conciliar"}
        </Button>
      </form>
      <details>
        <summary className="cursor-pointer text-sm">No aparece en el banco</summary>
        <form action={reject} className="mt-2 flex flex-wrap items-end gap-2">
          <input type="hidden" name="paymentId" value={paymentId} />
          <div className="flex min-w-60 flex-1 flex-col gap-1.5">
            <Label htmlFor={`reason-${paymentId}`}>Motivo (lo ve la familia)</Label>
            <Input
              id={`reason-${paymentId}`}
              name="reason"
              minLength={5}
              maxLength={300}
              required
            />
          </div>
          <Button type="submit" variant="outline" disabled={busy}>
            {rejecting ? "Rechazando…" : "Rechazar"}
          </Button>
        </form>
      </details>
      <Feedback state={okState} />
      <Feedback state={noState} />
    </div>
  );
}
