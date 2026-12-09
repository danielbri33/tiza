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

// ── Bloqueo de reservas por deuda ───────────────────────────────────

/** Días máximos que se aceptan (un año). */
const MAX_BLOCK_DAYS = 365;

/** Días de deuda vencida tras los que la familia no puede reservar; null = sin bloqueo. */
export async function bookingBlockSetting(
  member: BillingMember,
  { client }: BillingOptions = {},
): Promise<number | null> {
  if (!can(member.actor, "org.edit")) throw new BillingError("forbidden");
  const row = await runAs(
    member,
    (tx) => tx.orgSettings.findUnique({ where: { organizationId: member.organizationId } }),
    client,
  );
  return row?.blockBookingOverdueDays ?? null;
}

/** La dueña activa (con N días) o desactiva (null) el bloqueo de reservas por deuda. */
export async function saveBookingBlockSetting(
  member: BillingMember,
  days: number | null,
  { client }: BillingOptions = {},
): Promise<void> {
  if (!can(member.actor, "org.edit")) throw new BillingError("forbidden");
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > MAX_BLOCK_DAYS)) {
    throw new BillingError("invalid_block_days");
  }
  const organizationId = member.organizationId;
  await runAs(
    member,
    async (tx) => {
      const before = await tx.orgSettings.findUnique({ where: { organizationId } });
      await tx.orgSettings.upsert({
        where: { organizationId },
        create: { organizationId, blockBookingOverdueDays: days },
        update: { blockBookingOverdueDays: days },
      });
      await auditLog(tx, {
        organizationId,
        actorId: member.actor.userId,
        action: "org.settings",
        entity: "org_settings",
        entityId: organizationId,
        before: { block_booking_overdue_days: before?.blockBookingOverdueDays ?? null },
        after: { block_booking_overdue_days: days },
      });
    },
    client,
  );
}
