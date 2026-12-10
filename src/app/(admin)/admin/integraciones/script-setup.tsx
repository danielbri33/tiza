"use client";

import { useActionState, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { type ScriptKeyState, scriptKeyAction } from "./actions";

function CopyButton({ text, label }: { text: string; label: string }) {
  const [result, setResult] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        className="h-10"
        onClick={() =>
          navigator.clipboard.writeText(text).then(
            () => setResult("copied"),
            () => setResult("failed"),
          )
        }
      >
        {label}
      </Button>
      <span role="status" className="text-sm">
        {result === "copied" && "Copiado"}
        {result === "failed" && "No se pudo copiar"}
      </span>
    </span>
  );
}

function CopyField({ id, label, value }: { id: string; label: string; value: string }) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} readOnly value={value} onFocus={(e) => e.target.select()} className="h-10" />
      <CopyButton text={value} label={`Copiar ${label.toLowerCase()}`} />
    </div>
  );
}

/** Pasos para instalar el Apps Script y crear su clave. Solo la dueña. */
export function ScriptSetup({ hasKey, script }: { hasKey: boolean; script: string }) {
  const [state, action, pending] = useActionState<ScriptKeyState>(scriptKeyAction, {
    status: "idle",
  });
  return (
    <ol className="list-decimal space-y-4 pl-5 text-sm">
      <li className="space-y-2">
        <p>
          En la planilla, abre <strong>Extensiones → Apps Script</strong>, reemplaza lo que haya por
          este script y guarda.
        </p>
        <CopyButton text={script} label="Copiar script" />
      </li>
      <li className="space-y-3">
        <p>
          Crea la clave con la que la planilla se identifica.
          {hasKey && " Ya hay una: si creas otra, la anterior deja de servir."}
        </p>
        <form action={action}>
          <Button type="submit" disabled={pending} className="h-10">
            {pending ? "Creando…" : hasKey ? "Crear una clave nueva" : "Crear clave"}
          </Button>
        </form>
        {state.status === "error" && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{state.message}</AlertDescription>
          </Alert>
        )}
        {state.status === "ok" && (
          <div className="flex flex-col gap-4">
            <p role="status">
              Clave creada. Cópiala ahora: no se vuelve a mostrar. Quien la tenga, o pueda editar la
              planilla, puede cambiar alumnos a tu nombre.
            </p>
            <CopyField id="script-url" label="Dirección" value={state.webhookUrl} />
            <CopyField id="script-key" label="Clave" value={state.scriptKey} />
          </div>
        )}
      </li>
      <li>
        Recarga la planilla, abre el menú <strong>Tiza → Conectar con Tiza</strong> y pega la
        dirección y la clave.
      </li>
    </ol>
  );
}
