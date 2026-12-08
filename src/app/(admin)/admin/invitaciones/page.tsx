import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { requireMember } from "@/lib/current-member";
import { formatDateCL } from "@/lib/format";
import {
  invitableRoles,
  listInvitations,
  listStudentOptions,
} from "@/modules/identity/application/invitations";
import { ROLE_LABELS } from "@/modules/identity/domain/role-home";

import { InviteForm } from "./invite-form";

export const metadata: Metadata = { title: "Invitaciones · Tiza" };

const STATUS_LABELS = {
  pending: "Pendiente",
  accepted: "Aceptada",
  expired: "Vencida",
} as const;

export default function InvitationsPage() {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Invitaciones</h1>
        <p className="text-muted-foreground">
          Las cuentas se crean solo por invitación. Cada enlace sirve una vez y vence en 7 días.
          Reinvitar a alguien anula su enlace anterior.
        </p>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  const { organization, actor } = await requireMember(["owner", "admin"]);
  await connection(); // el estado de cada invitación depende de la hora actual
  const inviter = { organizationId: organization.id, actor };
  const [invitations, students] = await Promise.all([
    listInvitations(inviter),
    listStudentOptions(inviter),
  ]);

  return (
    <div className="grid gap-8 md:grid-cols-[minmax(0,20rem)_1fr]">
      <div className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold">Invitar a alguien</h2>
        <InviteForm roles={invitableRoles(actor)} students={students} />
      </div>

      <div className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold">Últimas invitaciones</h2>
        {invitations.length === 0 ? (
          <p className="text-muted-foreground">Todavía no hay invitaciones.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b text-muted-foreground">
                <tr>
                  <th scope="col" className="py-2 pr-4 font-medium">
                    Correo
                  </th>
                  <th scope="col" className="py-2 pr-4 font-medium">
                    Rol
                  </th>
                  <th scope="col" className="py-2 pr-4 font-medium">
                    Estado
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    Vence
                  </th>
                </tr>
              </thead>
              <tbody>
                {invitations.map((inv) => (
                  <tr key={inv.id} className="border-b last:border-0">
                    <td className="py-2 pr-4 break-all">{inv.email}</td>
                    <td className="py-2 pr-4">
                      {ROLE_LABELS[inv.role]}
                      {inv.studentName && (
                        <span className="block text-muted-foreground">de {inv.studentName}</span>
                      )}
                    </td>
                    <td className="py-2 pr-4">{STATUS_LABELS[inv.status]}</td>
                    <td className="py-2">{formatDateCL(inv.expiresAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
