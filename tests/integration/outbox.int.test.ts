import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { withOrg } from "@/lib/db";
import type { Email } from "@/lib/email";
import { emitEvent } from "@/lib/outbox";
import {
  type OutboxHandlers,
  PermanentOutboxError,
  processOutboxForOrg,
} from "@/modules/notifications/application/outbox";
import { OUTBOX_MAX_ATTEMPTS } from "@/modules/notifications/domain/outbox";
import { outboxHandlers } from "@/modules/notifications/infrastructure/outbox-handlers";

import { connectAndSeed } from "./helpers";

// Noviembre de 2029. Este archivo usa un espacio propio: el procesador solo
// toca sus eventos y no los de otros archivos de test.
const NOW = new Date("2029-11-05T12:00:00Z");
const MINUTE = 60_000;

describe("Procesador del outbox", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let orgId: string;

  const emit = (type: string, payload: object = {}) =>
    withOrg(orgId, (tx) => emitEvent(tx, orgId, type, payload), { client: app });
  const events = () =>
    admin.outboxEvent.findMany({ where: { organizationId: orgId }, orderBy: { id: "asc" } });
  const processOrg = (handlers: OutboxHandlers, now = NOW, batchSize?: number) =>
    processOutboxForOrg(orgId, handlers, { client: app, now, batchSize });
  /** Deja los eventos como si se hubieran creado en `at`. */
  const backdate = (at: Date) =>
    admin.outboxEvent.updateMany({
      where: { organizationId: orgId },
      data: { createdAt: at, nextAttemptAt: at },
    });

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
  });

  const created: string[] = [];

  afterAll(async () => {
    // Otros archivos cuentan los espacios (RLS, tareas): se borran los de este.
    await admin.organization.deleteMany({ where: { id: { in: created } } });
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  // Cada test parte con un espacio nuevo y vacío.
  const freshOrg = async () => {
    const org = await admin.organization.create({
      data: {
        slug: `outbox-${randomUUID().slice(0, 8)}`,
        name: "Academia Outbox",
        kind: "academy",
      },
    });
    orgId = org.id;
    created.push(org.id);
  };

  it("publica en orden; un tipo sin manejador se da por publicado", async () => {
    await freshOrg();
    await emit("test.uno", { n: 1 });
    await emit("test.dos", { n: 2 });
    await emit("test.sin_manejador");
    await backdate(new Date(NOW.getTime() - MINUTE));

    const seen: unknown[] = [];
    const run = await processOrg({
      "test.uno": async (e) => void seen.push(e.payload),
      "test.dos": async (e) => void seen.push(e.payload),
    });

    expect(run).toMatchObject({ published: 3, retried: 0, failed: 0 });
    expect(seen).toEqual([{ n: 1 }, { n: 2 }]);
    const rows = await events();
    expect(rows.every((r) => r.status === "published" && r.attempts === 1)).toBe(true);
    expect(rows[0]!.publishedAt).toEqual(NOW);

    // Ya publicados: otra pasada no los vuelve a tomar.
    expect(await processOrg({ "test.uno": async () => void seen.push("otra vez") })).toMatchObject({
      published: 0,
    });
    expect(seen).toHaveLength(2);
  });

  it("si falla, reintenta con espera creciente hasta darlo por fallido", async () => {
    await freshOrg();
    await emit("test.falla");
    await backdate(new Date(NOW.getTime() - MINUTE));
    const failing: OutboxHandlers = {
      "test.falla": async () => {
        throw new Error("Sheets caído");
      },
    };

    expect(await processOrg(failing)).toMatchObject({ retried: 1 });
    let [row] = await events();
    expect(row).toMatchObject({ status: "pending", attempts: 1, lastError: "Sheets caído" });
    expect(row!.nextAttemptAt).toEqual(new Date(NOW.getTime() + MINUTE));

    // Antes de que toque, no se toma.
    expect(await processOrg(failing, new Date(NOW.getTime() + 30_000))).toMatchObject({
      retried: 0,
    });

    // Segundo intento: espera 2 minutos.
    let now = new Date(NOW.getTime() + MINUTE);
    await processOrg(failing, now);
    [row] = await events();
    expect(row!.attempts).toBe(2);
    expect(row!.nextAttemptAt).toEqual(new Date(now.getTime() + 2 * MINUTE));

    // Hasta el máximo de intentos.
    for (let i = 3; i <= OUTBOX_MAX_ATTEMPTS; i++) {
      now = row!.nextAttemptAt;
      await processOrg(failing, now);
      [row] = await events();
    }
    expect(row).toMatchObject({ status: "failed", attempts: OUTBOX_MAX_ATTEMPTS });

    // Un reintento que sí funciona: pasa a publicado (con otro evento).
    await emit("test.falla");
    await backdate(new Date(NOW.getTime() - MINUTE));
    await processOrg(failing);
    const second = (await events()).at(-1)!;
    await processOrg({ "test.falla": async () => {} }, second.nextAttemptAt);
    expect((await events()).at(-1)).toMatchObject({ status: "published", lastError: null });
  });

  it("un error permanente lo da por fallido de inmediato", async () => {
    await freshOrg();
    await emit("test.malo");
    await backdate(new Date(NOW.getTime() - MINUTE));
    const run = await processOrg({
      "test.malo": async () => {
        throw new PermanentOutboxError("datos inválidos");
      },
    });
    expect(run).toMatchObject({ failed: 1 });
    expect((await events())[0]).toMatchObject({ status: "failed", attempts: 1 });
  });

  it("dos procesadores a la vez no toman el mismo evento", async () => {
    await freshOrg();
    for (let i = 0; i < 6; i++) await emit("test.cuenta", { i });
    await backdate(new Date(NOW.getTime() - MINUTE));
    const handled: number[] = [];
    const handlers: OutboxHandlers = {
      "test.cuenta": async (e) => {
        await new Promise((r) => setTimeout(r, 20));
        handled.push((e.payload as { i: number }).i);
      },
    };
    const [a, b] = await Promise.all([processOrg(handlers, NOW, 4), processOrg(handlers, NOW, 4)]);
    expect(a.published + b.published).toBe(6);
    expect(handled.sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("un evento arrendado por un proceso que murió se vuelve a tomar al vencer el arriendo", async () => {
    await freshOrg();
    await emit("test.lento");
    await backdate(new Date(NOW.getTime() - MINUTE));
    // Simula el arriendo de un proceso que murió a mitad.
    await admin.outboxEvent.updateMany({
      where: { organizationId: orgId },
      data: { attempts: 1, nextAttemptAt: new Date(NOW.getTime() + 5 * MINUTE) },
    });
    const ok: OutboxHandlers = { "test.lento": async () => {} };
    expect(await processOrg(ok)).toMatchObject({ published: 0 });
    expect(await processOrg(ok, new Date(NOW.getTime() + 5 * MINUTE))).toMatchObject({
      published: 1,
    });
    expect((await events())[0]!.attempts).toBe(2);
  });

  it("el espacio aparece en la lista de pendientes solo si tiene eventos que ya tocan", async () => {
    await freshOrg();
    const due = (now: Date) =>
      app.$queryRaw<{ id: string }[]>`SELECT outbox_due_organization_ids(${now}) AS id`.then(
        (rows) => rows.map((r) => r.id),
      );
    await emit("test.x");
    await backdate(new Date(NOW.getTime() + MINUTE));
    expect(await due(NOW)).not.toContain(orgId);
    expect(await due(new Date(NOW.getTime() + MINUTE))).toContain(orgId);
  });

  describe("correo del recordatorio de pago", () => {
    let outbox: Email[];
    const send = async (e: Email) => {
      outbox.push(e);
    };
    let failNext = false;
    const flakySend = async (e: Email) => {
      if (failNext) {
        failNext = false;
        throw new Error("Resend caído");
      }
      outbox.push(e);
    };

    /** Alumno con dos apoderados; solo `payer` paga. */
    const family = async () => {
      const mk = (name: string) =>
        admin.user.create({ data: { name, email: `${randomUUID()}@test.cl` } });
      const [sUser, payer, other] = await Promise.all([
        mk("Lucas Deudor"),
        mk("Rosa Pagadora"),
        mk("Juan No Paga"),
      ]);
      const student = await admin.student.create({
        data: { organizationId: orgId, userId: sUser.id, isMinor: true },
      });
      for (const [u, isPayer] of [
        [payer, true],
        [other, false],
      ] as const) {
        const g = await admin.guardian.create({ data: { organizationId: orgId, userId: u.id } });
        await admin.studentGuardian.create({
          data: {
            organizationId: orgId,
            studentId: student.id,
            guardianId: g.id,
            relationship: "madre",
            isPayer,
          },
        });
      }
      return { studentId: student.id, payer, other };
    };
    const reminder = (studentId: string, kind = "overdue_7") => ({
      student_id: studentId,
      kind,
      due_on: "2029-10-29",
      amount: 45_000,
    });

    it("manda el correo al apoderado que paga, una sola vez", async () => {
      await freshOrg();
      const f = await family();
      await emit("payment.reminder", reminder(f.studentId));
      await backdate(new Date(NOW.getTime() - MINUTE));

      outbox = [];
      const run = await processOutboxForOrg(orgId, outboxHandlers, { client: app, now: NOW, send });
      expect(run.published).toBe(1);
      expect(outbox).toHaveLength(1);
      expect(outbox[0]!.to).toBe(f.payer.email);
      expect(outbox[0]!.subject).toBe("Pago vencido de Lucas Deudor: $45.000");
      expect(outbox[0]!.text).toContain("Hola, Rosa Pagadora");
      expect(outbox[0]!.text).toContain("venció el 29 oct 2029");
      expect(outbox[0]!.text).toContain("/familia/pagos");
    });

    it("si Resend falla, se reintenta y el correo sale una vez", async () => {
      await freshOrg();
      const f = await family();
      await emit("payment.reminder", reminder(f.studentId, "due_today"));
      await backdate(new Date(NOW.getTime() - MINUTE));

      outbox = [];
      failNext = true;
      const opts = { client: app, send: flakySend };
      expect(await processOutboxForOrg(orgId, outboxHandlers, { ...opts, now: NOW })).toMatchObject(
        { retried: 1 },
      );
      expect(outbox).toHaveLength(0);
      // email_deliveries deja reintentar el envío fallido después de un rato.
      const later = new Date(NOW.getTime() + 15 * MINUTE);
      expect(
        await processOutboxForOrg(orgId, outboxHandlers, { ...opts, now: later }),
      ).toMatchObject({ published: 1 });
      expect(outbox.map((e) => e.subject)).toEqual(["Hoy vence el pago de Lucas Deudor: $45.000"]);
    });

    it("no manda recordatorios viejos ni con datos inválidos", async () => {
      await freshOrg();
      const f = await family();
      await emit("payment.reminder", reminder(f.studentId));
      await backdate(new Date(NOW.getTime() - 3 * 24 * 60 * MINUTE));
      await emit("payment.reminder", { student_id: "no-es-uuid" });
      await admin.outboxEvent.updateMany({
        where: { organizationId: orgId },
        data: { nextAttemptAt: new Date(NOW.getTime() - MINUTE) },
      });

      outbox = [];
      const run = await processOutboxForOrg(orgId, outboxHandlers, { client: app, now: NOW, send });
      expect(run).toMatchObject({ published: 1, failed: 1 });
      expect(outbox).toHaveLength(0);
    });
  });
});
