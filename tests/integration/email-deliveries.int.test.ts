import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { withOrg } from "@/lib/db";
import type { Email, SendOptions } from "@/lib/email";
import {
  sendEmailOnce,
  STALE_SENDING_MS,
} from "@/modules/notifications/application/email-deliveries";

import { CUMBRE, IGNACIO, connectAndSeed, expectPgError } from "./helpers";

const email: Email = { to: "apoderada@ejemplo.cl", subject: "Recordatorio", text: "Mañana." };
const NOW = new Date("2029-05-10T12:00:00Z");

describe("Correo una sola vez (email_deliveries)", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  const calls: { email: Email; options?: SendOptions }[] = [];
  let failing = false;
  const send = async (e: Email, options?: SendOptions) => {
    if (failing) throw new Error("Resend caído");
    calls.push({ email: e, options });
  };
  const key = () => `prueba:${randomUUID()}`;
  const row = (dedupeKey: string, organizationId = CUMBRE) =>
    admin.emailDelivery.findUniqueOrThrow({
      where: { organizationId_dedupeKey: { organizationId, dedupeKey } },
    });

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("lo manda una vez con su clave de idempotencia; la segunda no lo repite", async () => {
    failing = false;
    const k = key();
    const before = calls.length;
    expect(await sendEmailOnce(CUMBRE, k, email, { client: app, send, now: NOW })).toBe("sent");
    expect(await sendEmailOnce(CUMBRE, k, email, { client: app, send, now: NOW })).toBe(
      "already_sent",
    );
    expect(calls.slice(before)).toEqual([{ email, options: { idempotencyKey: `${CUMBRE}:${k}` } }]);
    expect(await row(k)).toMatchObject({
      status: "sent",
      attempts: 1,
      toEmail: email.to,
      subject: email.subject,
      sentAt: NOW,
      lastError: null,
    });
  });

  it("si falla queda failed con el error, y el siguiente intento lo manda", async () => {
    const k = key();
    failing = true;
    expect(await sendEmailOnce(CUMBRE, k, email, { client: app, send, now: NOW })).toBe("failed");
    expect(await row(k)).toMatchObject({
      status: "failed",
      lastError: "Resend caído",
      sentAt: null,
    });

    failing = false;
    const later = new Date(NOW.getTime() + 60_000);
    expect(await sendEmailOnce(CUMBRE, k, email, { client: app, send, now: later })).toBe("sent");
    expect(await row(k)).toMatchObject({
      status: "sent",
      attempts: 2,
      sentAt: later,
      lastError: null,
    });
  });

  it("uno en curso no se toma de nuevo, salvo que haya quedado trabado", async () => {
    failing = false;
    const k = key();
    await admin.emailDelivery.create({
      data: {
        organizationId: CUMBRE,
        dedupeKey: k,
        toEmail: email.to,
        subject: email.subject,
        lastAttemptAt: NOW,
      },
    });
    const soon = new Date(NOW.getTime() + 60_000);
    expect(await sendEmailOnce(CUMBRE, k, email, { client: app, send, now: soon })).toBe(
      "in_progress",
    );
    const stale = new Date(NOW.getTime() + STALE_SENDING_MS + 1);
    expect(await sendEmailOnce(CUMBRE, k, email, { client: app, send, now: stale })).toBe("sent");
    expect(await row(k)).toMatchObject({ status: "sent", attempts: 2 });
  });

  it("la clave es por espacio y cada espacio ve solo sus envíos (RLS)", async () => {
    failing = false;
    const k = key();
    expect(await sendEmailOnce(CUMBRE, k, email, { client: app, send, now: NOW })).toBe("sent");
    expect(await sendEmailOnce(IGNACIO, k, email, { client: app, send, now: NOW })).toBe("sent");
    const seen = await withOrg(
      IGNACIO,
      (tx) => tx.emailDelivery.findMany({ where: { dedupeKey: k } }),
      { client: app },
    );
    expect(seen.map((r) => r.organizationId)).toEqual([IGNACIO]);
  });

  it("la base rechaza estados inválidos", async () => {
    const base = { organizationId: CUMBRE, toEmail: email.to, subject: email.subject };
    for (const data of [
      { ...base, dedupeKey: key(), status: "enviado" },
      { ...base, dedupeKey: key(), status: "sent" },
      { ...base, dedupeKey: "" },
      { ...base, dedupeKey: key(), attempts: 0 },
    ]) {
      expect(await expectPgError(() => admin.emailDelivery.create({ data }))).toBe("23514");
    }
  });
});
