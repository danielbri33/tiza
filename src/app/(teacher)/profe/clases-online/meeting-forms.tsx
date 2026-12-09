"use client";

import { useActionState, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";
import { CALENDAR_SCOPE } from "@/modules/integrations/domain/google";

import { type MeetingFormState, saveFixedLinkAction, setGoogleMeetAction } from "./actions";

function Result({ state }: { state: MeetingFormState }) {
  if (state.status === "error") {
    return (
      <Alert variant="destructive" role="alert">
        <AlertDescription>{state.message}</AlertDescription>
      </Alert>
    );
  }
  if (state.status === "ok") {
    return (
      <p role="status" className="text-sm">
        {state.message}
      </p>
    );
  }
  return null;
}

/** Enlace fijo del profe (su sala permanente). */
export function FixedLinkForm({ current }: { current: string | null }) {
  const [state, action, pending] = useActionState<MeetingFormState, FormData>(saveFixedLinkAction, {
    status: "idle",
  });
  // Controlado: si el enlace no es válido, lo escrito no se pierde al enviar.
  const [value, setValue] = useState(current ?? "");
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor="fixed-url">Enlace de tu sala</Label>
        <Input
          id="fixed-url"
          name="url"
          type="url"
          inputMode="url"
          placeholder="https://zoom.us/j/…"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-describedby="fixed-url-help"
          className="h-10"
        />
        <p id="fixed-url-help" className="text-sm text-muted-foreground">
          Zoom, Meet o Teams. Debe empezar con https://
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" name="intent" value="save" disabled={pending} className="h-10">
          {pending ? "Guardando…" : "Guardar enlace"}
        </Button>
        {current && (
          <Button
            type="submit"
            name="intent"
            value="remove"
            variant="outline"
            disabled={pending}
            onClick={() => setValue("")}
            className="h-10"
          >
            Quitar enlace
          </Button>
        )}
      </div>
      <Result state={state} />
    </form>
  );
}

/** Conectar la cuenta de Google con permiso de calendario (OAuth). */
export function ConnectGoogleButton() {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const connect = async () => {
    setPending(true);
    setError(null);
    const { error } = await authClient.linkSocial({
      provider: "google",
      scopes: [CALENDAR_SCOPE],
      callbackURL: "/profe/clases-online",
    });
    if (error) {
      setError("No pudimos abrir Google. Inténtalo de nuevo.");
      setPending(false);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button type="button" onClick={connect} disabled={pending} className="h-10">
          {pending ? "Abriendo Google…" : "Conectar Google"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** Activar o desactivar Google Meet (ya con el permiso dado). */
export function GoogleMeetToggle({ enabled }: { enabled: boolean }) {
  const [state, action, pending] = useActionState<MeetingFormState, FormData>(setGoogleMeetAction, {
    status: "idle",
  });
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="enabled" value={enabled ? "false" : "true"} />
      <div>
        <Button
          type="submit"
          variant={enabled ? "outline" : "default"}
          disabled={pending}
          className="h-10"
        >
          {enabled ? "Dejar de usar Google Meet" : "Usar Google Meet"}
        </Button>
      </div>
      <Result state={state} />
    </form>
  );
}
