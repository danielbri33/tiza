import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { withOrg } from "@/lib/db";
import { loadMember } from "@/modules/identity/application/membership";
import {
  listNotifications,
  markAllRead,
  markNotificationRead,
  notify,
  type NotificationsMember,
  unreadCount,
  userIdsWithRoles,
} from "@/modules/notifications/application/notifications";

import { CUMBRE, IGNACIO, connectAndSeed, expectPgError, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const cumbre = seed.memberships.filter((m) => m.organization_id === CUMBRE);
const ownerId = cumbre.find((m) => m.role === "owner")!.user_id;
const NOW = new Date("2029-08-01T12:00:00Z");

describe("Campanita de notificaciones", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  /** Dos personas propias de este archivo, para contar sin interferencias. */
  let ana: string;
  let beto: string;

  const as = async (userId: string): Promise<NotificationsMember> => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });
  const send = (organizationId: string, notice: Parameters<typeof notify>[2]) =>
    // Como una tarea programada: sin persona en la sesión.
    withOrg(organizationId, (tx) => notify(tx, organizationId, notice), { client: app });

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    const person = async (name: string) => {
      const user = await admin.user.create({
        data: { name, email: `${randomUUID()}@test.cl` },
      });
      await admin.membership.create({
        data: { organizationId: CUMBRE, userId: user.id, role: "teacher" },
      });
      return user.id;
    };
    ana = await person("Ana campanita");
    beto = await person("Beto campanita");
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("avisa a varias personas y no duplica con la misma clave", async () => {
    const notice = {
      userIds: [ana, beto, ana],
      kind: "attendance_missing",
      title: "Asistencia sin marcar",
      body: "La clase del martes no tiene asistencia.",
      link: "/profe/clases/123",
      dedupeKey: `prueba:${randomUUID()}`,
    };
    expect(await send(CUMBRE, notice)).toBe(2);
    expect(await send(CUMBRE, notice)).toBe(0);
    expect(await unreadCount(await as(ana), { client: app })).toBe(1);
    // Sin clave sí se repite.
    expect(await send(CUMBRE, { ...notice, userIds: [beto], dedupeKey: null })).toBe(1);
    expect(await unreadCount(await as(beto), { client: app })).toBe(2);
  });

  it("valida los datos: enlaces solo internos, título obligatorio", async () => {
    const base = { userIds: [ana], kind: "x", title: "Hola", body: "" };
    for (const link of ["https://otro.cl", "//otro.cl", "relativo"]) {
      await expect(send(CUMBRE, { ...base, link })).rejects.toThrow();
    }
    await expect(send(CUMBRE, { ...base, title: "  " })).rejects.toThrow();
    // La base también lo exige (por si alguien se salta notify).
    expect(
      await expectPgError(() =>
        admin.notification.create({
          data: {
            organizationId: CUMBRE,
            userId: ana,
            kind: "x",
            title: "t",
            body: "",
            link: "//x.cl",
          },
        }),
      ),
    ).toBe("23514");
  });

  it("cada persona ve y marca solo las suyas (RLS)", async () => {
    await send(CUMBRE, { userIds: [beto], kind: "x", title: "Solo para Beto", body: "" });
    const betoItems = await listNotifications(await as(beto), { client: app });
    const mine = betoItems.find((n) => n.title === "Solo para Beto")!;

    // Ana no la ve, ni aunque consulte sin filtrar por persona.
    const seenByAna = await withOrg(CUMBRE, (tx) => tx.notification.findMany({}), {
      client: app,
      userId: ana,
    });
    expect(seenByAna.every((n) => n.userId === ana)).toBe(true);
    expect(
      await markNotificationRead(await as(ana), mine.id, { client: app, now: NOW }),
    ).toBeNull();
    const updated = await withOrg(
      CUMBRE,
      (tx) => tx.notification.updateMany({ where: { id: mine.id }, data: { readAt: NOW } }),
      { client: app, userId: ana },
    );
    expect(updated.count).toBe(0);
    expect(
      (await admin.notification.findUniqueOrThrow({ where: { id: mine.id } })).readAt,
    ).toBeNull();
  });

  it("marcar una como leída devuelve su enlace; marcar todas deja el contador en cero", async () => {
    const member = await as(ana);
    await send(CUMBRE, {
      userIds: [ana],
      kind: "x",
      title: "Con enlace",
      body: "",
      link: "/profe/clases-online",
    });
    const items = await listNotifications(member, { client: app });
    expect(items[0]!.title).toBe("Con enlace");
    const before = await unreadCount(member, { client: app });

    expect(await markNotificationRead(member, items[0]!.id, { client: app, now: NOW })).toEqual({
      link: "/profe/clases-online",
    });
    expect(await unreadCount(member, { client: app })).toBe(before - 1);
    // Repetir no cambia la fecha de lectura.
    await markNotificationRead(member, items[0]!.id, {
      client: app,
      now: new Date(NOW.getTime() + 60_000),
    });
    expect(
      (await admin.notification.findUniqueOrThrow({ where: { id: items[0]!.id } })).readAt,
    ).toEqual(NOW);
    expect(await markNotificationRead(member, "no-es-uuid", { client: app })).toBeNull();

    expect(await markAllRead(member, { client: app, now: NOW })).toBe(before - 1);
    expect(await unreadCount(member, { client: app })).toBe(0);
  });

  it("encuentra a la academia por rol, solo en su espacio", async () => {
    const staff = await withOrg(CUMBRE, (tx) => userIdsWithRoles(tx, ["owner", "admin"]), {
      client: app,
    });
    expect(staff).toContain(ownerId);
    const ignacioOwners = seed.memberships
      .filter((m) => m.organization_id === IGNACIO && m.role === "owner")
      .map((m) => m.user_id);
    const cumbreOwners = new Set(cumbre.filter((m) => m.role === "owner").map((m) => m.user_id));
    for (const id of ignacioOwners.filter((id) => !cumbreOwners.has(id))) {
      expect(staff).not.toContain(id);
    }
  });
});
