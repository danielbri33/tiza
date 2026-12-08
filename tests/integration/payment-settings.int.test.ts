import { randomBytes } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { withOrg } from "@/lib/db";
import {
  loadGateway,
  mercadoPagoSettings,
  saveMercadoPagoCredentials,
} from "@/modules/billing/application/payment-settings";
import type { PaymentGateway } from "@/modules/billing/infrastructure/mercadopago-client";
import { loadMember } from "@/modules/identity/application/membership";

import { CUMBRE, IGNACIO, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const memberships = seed.memberships.filter((m) => m.organization_id === CUMBRE);
const ownerId = memberships.find((m) => m.role === "owner")!.user_id;
const adminId = memberships.find(
  (m) => m.role === "admin" && memberships.filter((x) => x.user_id === m.user_id).length === 1,
)!.user_id;

const key = randomBytes(32).toString("base64");
const TOKEN = "TEST-1234567890-abcdef-token-de-prueba";
const SECRET = "secreto-de-webhooks-de-prueba";

describe("Credenciales de Mercado Pago", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  const as = async (userId: string) => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
  });
  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("el dueño las guarda cifradas y queda en la auditoría sin secretos", async () => {
    const owner = await as(ownerId);
    await saveMercadoPagoCredentials(
      owner,
      { accessToken: TOKEN, webhookSecret: SECRET, liveMode: false },
      { client: app, key },
    );
    const row = await admin.paymentCredential.findFirstOrThrow({
      where: { organizationId: CUMBRE },
    });
    expect(row.accessTokenEnc).not.toContain(TOKEN);
    expect(row.webhookSecretEnc).not.toContain(SECRET);

    const audit = await admin.auditLog.findFirstOrThrow({
      where: { organizationId: CUMBRE, action: "payment.credentials" },
    });
    expect(JSON.stringify(audit)).not.toContain(TOKEN);
    expect(JSON.stringify(audit)).not.toContain(SECRET);

    const settings = await mercadoPagoSettings(owner, { client: app });
    expect(settings).toMatchObject({ configured: true, liveMode: false });
    expect(settings.webhookUrl).toMatch(new RegExp(`/api/webhooks/mercadopago/${CUMBRE}$`));
  });

  it("la pasarela se arma con el token descifrado", async () => {
    let usedToken = "";
    const fake = (token: string) => {
      usedToken = token;
      return {} as PaymentGateway;
    };
    const loaded = await withOrg(
      CUMBRE,
      (tx) => loadGateway(tx, CUMBRE, { gatewayFactory: fake, key }),
      { client: app },
    );
    expect(usedToken).toBe(TOKEN);
    expect(loaded?.webhookSecret).toBe(SECRET);
  });

  it("otro espacio no las ve (RLS) ni puede usarlas", async () => {
    const fromOther = await withOrg(
      IGNACIO,
      (tx) => tx.paymentCredential.findMany({ where: { organizationId: CUMBRE } }),
      { client: app },
    );
    expect(fromOther).toEqual([]);
    expect(
      await withOrg(IGNACIO, (tx) => loadGateway(tx, IGNACIO, { key }), { client: app }),
    ).toBeNull();
  });

  it("copiadas a otro espacio no se pueden descifrar", async () => {
    const row = await admin.paymentCredential.findFirstOrThrow({
      where: { organizationId: CUMBRE },
    });
    await admin.paymentCredential.create({
      data: {
        organizationId: IGNACIO,
        provider: "mercadopago",
        accessTokenEnc: row.accessTokenEnc,
        webhookSecretEnc: row.webhookSecretEnc,
      },
    });
    try {
      await expect(
        withOrg(IGNACIO, (tx) => loadGateway(tx, IGNACIO, { key }), { client: app }),
      ).rejects.toThrow();
    } finally {
      await admin.paymentCredential.delete({
        where: { organizationId_provider: { organizationId: IGNACIO, provider: "mercadopago" } },
      });
    }
  });

  it("el admin no puede verlas ni cambiarlas", async () => {
    const adminM = await as(adminId);
    await expect(mercadoPagoSettings(adminM, { client: app })).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(
      saveMercadoPagoCredentials(
        adminM,
        { accessToken: TOKEN, webhookSecret: SECRET, liveMode: true },
        { client: app, key },
      ),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});
