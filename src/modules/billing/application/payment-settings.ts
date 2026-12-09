import { auditLog } from "@/lib/audit";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import type { Tx } from "@/lib/db";
import { appUrl, credentialsKey } from "@/lib/env";
import { can } from "@/modules/identity/domain/permissions";

import { mercadoPagoGateway, type PaymentGateway } from "../infrastructure/mercadopago-client";
import { BillingError, type BillingMember, type BillingOptions, runAs } from "./common";

export const MERCADOPAGO = "mercadopago";

/** Crea la pasarela a partir del token (en tests se reemplaza por una falsa). */
export type GatewayFactory = (accessToken: string) => PaymentGateway;

export type PaymentOptions = BillingOptions & {
  gatewayFactory?: GatewayFactory;
  /** Clave de cifrado; por defecto CREDENTIALS_KEY. */
  key?: string;
};

/** URL a configurar en Mercado Pago (Tus integraciones → Webhooks) para este espacio. */
export function webhookUrl(organizationId: string): string {
  return `${appUrl()}/api/webhooks/mercadopago/${organizationId}`;
}

export type MercadoPagoSettings = {
  configured: boolean;
  liveMode: boolean;
  updatedAt: Date | null;
  webhookUrl: string;
};

export async function mercadoPagoSettings(
  member: BillingMember,
  { client }: BillingOptions = {},
): Promise<MercadoPagoSettings> {
  if (!can(member.actor, "org.edit")) throw new BillingError("forbidden");
  const row = await runAs(
    member,
    (tx) =>
      tx.paymentCredential.findUnique({
        where: {
          organizationId_provider: { organizationId: member.organizationId, provider: MERCADOPAGO },
        },
        select: { liveMode: true, updatedAt: true },
      }),
    client,
  );
  return {
    configured: !!row,
    liveMode: row?.liveMode ?? false,
    updatedAt: row?.updatedAt ?? null,
    webhookUrl: webhookUrl(member.organizationId),
  };
}

/** ¿El espacio ya configuró Mercado Pago? (sin descifrar nada; lo puede ver la familia). */
export async function onlinePaymentsEnabled(
  member: BillingMember,
  { client }: BillingOptions = {},
): Promise<boolean> {
  const row = await runAs(
    member,
    (tx) =>
      tx.paymentCredential.findUnique({
        where: {
          organizationId_provider: { organizationId: member.organizationId, provider: MERCADOPAGO },
        },
        select: { organizationId: true },
      }),
    client,
  );
  return !!row;
}

export type CredentialsInput = { accessToken: string; webhookSecret: string; liveMode: boolean };

/**
 * Guarda (o reemplaza) las credenciales de Mercado Pago del espacio. Solo el
 * dueño. Se guardan cifradas y atadas al espacio; la auditoría registra el
 * cambio, nunca los secretos.
 */
export async function saveMercadoPagoCredentials(
  member: BillingMember,
  input: CredentialsInput,
  { client, key = credentialsKey() }: PaymentOptions = {},
): Promise<void> {
  if (!can(member.actor, "org.edit")) throw new BillingError("forbidden");
  const orgId = member.organizationId;
  const data = {
    accessTokenEnc: encryptSecret(input.accessToken.trim(), `${orgId}:access_token`, key),
    webhookSecretEnc: encryptSecret(input.webhookSecret.trim(), `${orgId}:webhook_secret`, key),
    liveMode: input.liveMode,
  };
  await runAs(
    member,
    async (tx) => {
      await tx.paymentCredential.upsert({
        where: { organizationId_provider: { organizationId: orgId, provider: MERCADOPAGO } },
        create: { organizationId: orgId, provider: MERCADOPAGO, ...data },
        update: data,
      });
      await auditLog(tx, {
        organizationId: orgId,
        actorId: member.actor.userId,
        action: "payment.credentials",
        entity: "payment_credentials",
        entityId: orgId,
        after: { provider: MERCADOPAGO, live_mode: input.liveMode },
      });
    },
    client,
  );
}

export type LoadedGateway = { gateway: PaymentGateway; webhookSecret: string; liveMode: boolean };

/** Pasarela del espacio con sus secretos descifrados, o null si no la configuró. */
export async function loadGateway(
  tx: Tx,
  organizationId: string,
  { gatewayFactory = mercadoPagoGateway, key = credentialsKey() }: PaymentOptions = {},
): Promise<LoadedGateway | null> {
  const row = await tx.paymentCredential.findUnique({
    where: { organizationId_provider: { organizationId, provider: MERCADOPAGO } },
  });
  if (!row) return null;
  return {
    gateway: gatewayFactory(
      decryptSecret(row.accessTokenEnc, `${organizationId}:access_token`, key),
    ),
    webhookSecret: decryptSecret(row.webhookSecretEnc, `${organizationId}:webhook_secret`, key),
    liveMode: row.liveMode,
  };
}
