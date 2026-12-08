"use client";

import { useActionState, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Role } from "@/modules/identity/domain/permissions";
import { ROLE_LABELS } from "@/modules/identity/domain/role-home";

import { inviteAction, type InviteState } from "./actions";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-base md:text-sm " +
  "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:border-ring";

type Props = {
  roles: Role[];
  students: { id: string; name: string; isMinor: boolean }[];
};

export function InviteForm({ roles, students }: Props) {
  const [state, action, pending] = useActionState<InviteState, FormData>(inviteAction, {
    status: "idle",
  });
  const [role, setRole] = useState<Role | "">("");

  return (
    // Tras enviar, React limpia el formulario: el rol vuelve a "sin elegir".
    <form action={action} onReset={() => setRole("")} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="invite-email">Correo</Label>
        <Input id="invite-email" name="email" type="email" autoComplete="off" required />
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="invite-role">Rol</Label>
        <select
          id="invite-role"
          name="role"
          required
          value={role}
          onChange={(e) => setRole(e.target.value as Role | "")}
          className={selectClass}
        >
          <option value="" disabled>
            Elige un rol
          </option>
          {roles.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
      </div>

      {role === "guardian" && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="invite-student">Pupilo/a</Label>
          <select
            id="invite-student"
            name="studentId"
            required
            defaultValue=""
            className={selectClass}
          >
            <option value="" disabled>
              Elige al alumno/a
            </option>
            {students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.isMinor ? " (menor de edad)" : ""}
              </option>
            ))}
          </select>
          <p className="text-sm text-muted-foreground">
            Si es menor de edad, al aceptar se le pedirá el consentimiento de datos.
          </p>
        </div>
      )}

      {state.status === "error" && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      )}
      {state.status === "sent" && (
        <Alert role="status">
          <AlertDescription>
            Invitación enviada a {state.email}. El enlace sirve una vez y vence en 7 días.
          </AlertDescription>
        </Alert>
      )}

      <Button type="submit" disabled={pending} className="self-start">
        {pending ? "Enviando…" : "Enviar invitación"}
      </Button>
    </form>
  );
}
