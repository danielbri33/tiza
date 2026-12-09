"use client";

import { useActionState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import {
  approveRefundAction,
  type RefundFormState,
  rejectRefundAction,
  requestRefundAction,
} from "./actions";

const idle: RefundFormState = { status: "idle" };

function Feedback({ state }: { state: RefundFormState }) {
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

/** Pedir (admin) o hacer (dueña) una devolución de un pago. */
export function RequestRefundForm({
  paymentId,
  remaining,
  isOwner,
}: {
  paymentId: string;
  /** Lo que queda por devolver, formateado sin signo ("38.000"). */
  remaining: string;
  isOwner: boolean;
}) {
  const [state, action, pending] = useActionState(requestRefundAction, idle);
  return (
    <details>
      <summary className="cursor-pointer text-sm">
        {isOwner ? "Devolver" : "Pedir devolución"}
      </summary>
      <form action={action} className="mt-2 flex flex-col gap-3">
        <input type="hidden" name="paymentId" value={paymentId} />
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`amount-${paymentId}`}>Monto a devolver</Label>
            <Input
              id={`amount-${paymentId}`}
              name="amount"
              inputMode="numeric"
              defaultValue={remaining}
              className="w-36"
              required
            />
          </div>
          <div className="flex min-w-60 flex-1 flex-col gap-1.5">
            <Label htmlFor={`reason-${paymentId}`}>Motivo</Label>
            <Input
              id={`reason-${paymentId}`}
              name="reason"
              minLength={5}
              maxLength={300}
              required
            />
          </div>
          <Button type="submit" variant={isOwner ? "default" : "outline"} disabled={pending}>
            {pending ? "Enviando…" : isOwner ? "Devolver" : "Pedir a la dueña"}
          </Button>
        </div>
        <Feedback state={state} />
      </form>
    </details>
  );
}

/** La dueña aprueba o rechaza una devolución pedida. */
export function ReviewRefund({ refundId, retry }: { refundId: string; retry: boolean }) {
  const [okState, approve, approving] = useActionState(approveRefundAction, idle);
  const [noState, reject, rejecting] = useActionState(rejectRefundAction, idle);
  const busy = approving || rejecting;
  return (
    <div className="flex flex-col gap-3">
      <form action={approve}>
        <input type="hidden" name="refundId" value={refundId} />
        <Button type="submit" disabled={busy}>
          {approving ? "Devolviendo…" : retry ? "Reintentar devolución" : "Aprobar y devolver"}
        </Button>
      </form>
      {!retry && (
        <details>
          <summary className="cursor-pointer text-sm">Rechazar</summary>
          <form action={reject} className="mt-2 flex flex-wrap items-end gap-2">
            <input type="hidden" name="refundId" value={refundId} />
            <div className="flex min-w-60 flex-1 flex-col gap-1.5">
              <Label htmlFor={`no-${refundId}`}>Motivo</Label>
              <Input id={`no-${refundId}`} name="reason" minLength={5} maxLength={300} required />
            </div>
            <Button type="submit" variant="outline" disabled={busy}>
              {rejecting ? "Rechazando…" : "Rechazar"}
            </Button>
          </form>
        </details>
      )}
      <Feedback state={okState} />
      <Feedback state={noState} />
    </div>
  );
}
