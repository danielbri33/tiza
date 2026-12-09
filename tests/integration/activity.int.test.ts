import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { withOrg } from "@/lib/db";
import { emitEvent } from "@/lib/outbox";
import { loadMember } from "@/modules/identity/application/membership";
import {
  activitySince,
  activityStream,
  recentActivity,
} from "@/modules/notifications/application/activity";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
/** Un profe de Cumbre que no es también dueño ni admin. */
const cumbreTeacher = seed.teachers.find(
  (t) =>
    t.organization_id === CUMBRE &&
    !seed.memberships.some(
      (m) => m.user_id === t.user_id && m.organization_id === CUMBRE && m.role !== "teacher",
    ),
)!;

type Member = Parameters<typeof recentActivity>[0];

/** Lee un stream SSE completo (termina solo por maxMs) y devuelve los mensajes con id. */
async function readAll(stream: ReadableStream<Uint8Array>) {
  const text = await new Response(stream).text();
  return text
    .split("\n\n")
    .filter((block) => block.startsWith("id: "))
    .map((block) => {
      const [idLine, dataLine] = block.split("\n");
      return { id: idLine!.slice(4), data: JSON.parse(dataLine!.slice(6)) as { type: string } };
    });
}

describe("Actividad en vivo (SSE)", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let orgId: string;
  let owner: Member;

  const emit = (type: string, payload: object = {}) =>
    withOrg(orgId, (tx) => emitEvent(tx, orgId, type, payload), { client: app });

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    // Espacio propio: el cursor y los conteos no dependen de otros archivos.
    const org = await admin.organization.create({
      data: {
        slug: `activity-${randomUUID().slice(0, 8)}`,
        name: "Academia Vivo",
        kind: "academy",
      },
    });
    orgId = org.id;
    const user = await admin.user.create({
      data: { name: "Dueña Vivo", email: `${randomUUID()}@test.cl` },
    });
    await admin.membership.create({
      data: { organizationId: orgId, userId: user.id, role: "owner" },
    });
    owner = { organizationId: orgId, actor: (await loadMember(user.id, orgId, app))!.actor };
  });

  afterAll(async () => {
    // Otros archivos cuentan los espacios: se borra el de este.
    await admin.organization.deleteMany({ where: { id: orgId } });
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("muestra solo los eventos con rótulo, con su monto; el cursor es el último de cualquier tipo", async () => {
    await emit("payment.received", { amount: 45_000, secret: "no debe salir" });
    await emit("lesson.booked", { lessonId: randomUUID() });
    await emit("payment.reminder", { amount: 1 }); // interno: no se muestra

    const { items, lastId } = await recentActivity(owner, { client: app });
    expect(items.map((i) => [i.label, i.amount])).toEqual([
      ["Nueva reserva", null],
      ["Pago recibido", 45_000],
    ]);
    expect(JSON.stringify(items)).not.toContain("no debe salir");
    const last = await admin.outboxEvent.findFirstOrThrow({
      where: { organizationId: orgId },
      orderBy: { id: "desc" },
    });
    expect(lastId).toBe(last.id.toString());
  });

  it("el stream manda lo nuevo y, al reconectar desde el último id, sigue sin repetir ni perder", async () => {
    const { lastId } = await recentActivity(owner, { client: app });
    await emit("transfer.reported", { amount: 20_000 });
    await emit("attendance.marked");

    const first = await readAll(
      activityStream(owner, BigInt(lastId), { client: app, pollMs: 10, maxMs: 60 }),
    );
    expect(first.map((m) => m.data.type)).toEqual(["transfer.reported", "attendance.marked"]);

    // Mientras estaba desconectado llegan más (uno interno al final).
    await emit("package.sold", { amount: 90_000 });
    await emit("payment.reminder");
    const second = await readAll(
      activityStream(owner, BigInt(first.at(-1)!.id), { client: app, pollMs: 10, maxMs: 60 }),
    );
    expect(second.map((m) => m.data.type)).toEqual(["package.sold", "cursor"]);

    // El mensaje "cursor" adelanta el Last-Event-ID: el interno no se revisa de nuevo.
    const cursorId = BigInt(second.at(-1)!.id);
    expect((await activitySince(owner, cursorId, { client: app })).items).toEqual([]);
  });

  it("solo la academia ve la actividad, y nunca la de otro espacio", async () => {
    const teacher = {
      organizationId: CUMBRE,
      actor: (await loadMember(cumbreTeacher.user_id, CUMBRE, app))!.actor,
    };
    await expect(recentActivity(teacher, { client: app })).rejects.toThrow("forbidden");
    expect(() => activityStream(teacher, 0n, { client: app })).toThrow("forbidden");

    // Los eventos de este espacio no aparecen en Cumbre (RLS por espacio).
    const cumbreOwner = seed.memberships.find(
      (m) => m.organization_id === CUMBRE && m.role === "owner",
    )!;
    const cumbre = {
      organizationId: CUMBRE,
      actor: (await loadMember(cumbreOwner.user_id, CUMBRE, app))!.actor,
    };
    const ours = await admin.outboxEvent.findMany({
      where: { organizationId: orgId },
      select: { id: true },
    });
    const seen = await activitySince(cumbre, 0n, { client: app, limit: 100_000 });
    const ids = new Set(seen.items.map((i) => i.id));
    expect(ours.some((e) => ids.has(e.id.toString()))).toBe(false);
  });
});
