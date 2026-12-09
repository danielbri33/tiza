import type { Metadata } from "next";
import { Suspense } from "react";

import { requireMember } from "@/lib/current-member";
import { formatDateTimeCL } from "@/lib/format";
import {
  bookingBlockSetting,
  mercadoPagoSettings,
} from "@/modules/billing/application/payment-settings";

import { BookingBlockForm } from "./booking-block-form";
import { CredentialsForm } from "./credentials-form";

export const metadata: Metadata = { title: "Pagos en línea · Tiza" };

export default function PaymentsSettingsPage() {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Pagos en línea</h1>
        <p className="text-muted-foreground">
          Conecta la cuenta de Mercado Pago de tu academia. Los pagos llegan directo a tu cuenta:
          Tiza no cobra comisión.
        </p>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  const { organization, actor } = await requireMember(["owner"]);
  const member = { organizationId: organization.id, actor };
  const settings = await mercadoPagoSettings(member);
  const blockDays = await bookingBlockSetting(member);
  return (
    <>
      <div className="flex flex-col gap-2 rounded-lg border p-4 text-sm">
        <p>
          Estado:{" "}
          <span className="font-medium">
            {settings.configured
              ? `conectado (${settings.liveMode ? "producción" : "modo de prueba"})`
              : "sin conectar"}
          </span>
          {settings.updatedAt && (
            <span className="text-muted-foreground">
              {" "}
              · actualizado el {formatDateTimeCL(settings.updatedAt)}
            </span>
          )}
        </p>
        <p className="break-all">
          URL de notificaciones (Webhooks):{" "}
          <span className="font-medium">{settings.webhookUrl}</span>
        </p>
        <p className="text-muted-foreground">
          Configúrala en Mercado Pago → Tus integraciones → Webhooks, con el evento
          &quot;Pagos&quot;.
        </p>
      </div>
      <CredentialsForm configured={settings.configured} />
      <BookingBlockForm days={blockDays} />
    </>
  );
}
