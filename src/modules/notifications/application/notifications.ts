import { z } from "zod";

import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import type { Actor } from "@/modules/identity/domain/permissions";

import { isInternalLink, type NotificationKind } from "../domain/notifications";

export type NotificationsMember = { organizationId: string; actor: Actor };
type Options = { client?: PrismaClient; now?: Date };

const noticeSchema = z.object({
  userIds: z.array(z.uuid()).max(500),
  kind: z.string().min(1).max(50),
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().max(500),
  link: z.string().refine(isInternalLink).nullish(),
  dedupeKey: z.string().min(1).max(200).nullish(),
});

export type Notice = {
  userIds: string[];
  kind: NotificationKind;
  title: string;
  body: string;
  /** Ruta interna a la que lleva el aviso ("/profe/clases/…"). */
  link?: string | null;
  /**
   * Si se repite (la tarea corre dos veces), no se duplica: un aviso por
   * persona y clave. Ej.: `lesson-missing-link:{lessonId}`.
   */
  dedupeKey?: string | null;
};

/**
 * Deja un aviso en la campanita de una o más personas, dentro de la
 * transacción del caso de uso (si falla, no queda el aviso). Devuelve cuántos
 * se crearon (los repetidos por `dedupeKey` no cuentan).
 */
export async function notify(tx: Tx, organizationId: string, notice: Notice): Promise<number> {
  const data = noticeSchema.parse(notice);
  const userIds = [...new Set(data.userIds)];
  if (userIds.length === 0) return 0;
  const { count } = await tx.notification.createMany({
    data: userIds.map((userId) => ({
      organizationId,
      userId,
      kind: data.kind,
      title: data.title,
      body: data.body,
      link: data.link ?? null,
      dedupeKey: data.dedupeKey ?? null,
    })),
    // ON CONFLICT DO NOTHING: el UNIQUE (espacio, persona, clave) evita duplicados.
    skipDuplicates: true,
  });
  return count;
}

/** Personas con alguno de esos roles en el espacio (para avisar a la academia). */
export async function userIdsWithRoles(
  tx: Tx,
  roles: readonly ("owner" | "admin" | "teacher" | "guardian" | "student")[],
): Promise<string[]> {
  const rows = await tx.membership.findMany({
    where: { role: { in: [...roles] } },
    select: { userId: true },
    distinct: ["userId"],
  });
  return rows.map((r) => r.userId);
}

// ── Campanita de quien mira ─────────────────────────────────────────

export type NotificationItem = {
  id: string;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  readAt: Date | null;
  createdAt: Date;
};

const asMe = <T>(member: NotificationsMember, fn: (tx: Tx) => Promise<T>, client?: PrismaClient) =>
  // app.user_id activa la política "solo las tuyas" de la base.
  withOrg(member.organizationId, fn, { client, userId: member.actor.userId });

/** Cuántas sin leer tiene esta persona en el espacio. */
export function unreadCount(member: NotificationsMember, options: Options = {}): Promise<number> {
  return asMe(
    member,
    (tx) => tx.notification.count({ where: { userId: member.actor.userId, readAt: null } }),
    options.client,
  );
}

/** Sus avisos, de los más nuevos a los más antiguos (hasta `limit`). */
export function listNotifications(
  member: NotificationsMember,
  { client, limit = 50 }: Options & { limit?: number } = {},
): Promise<NotificationItem[]> {
  return asMe(
    member,
    (tx) =>
      tx.notification.findMany({
        where: { userId: member.actor.userId },
        select: {
          id: true,
          kind: true,
          title: true,
          body: true,
          link: true,
          readAt: true,
          createdAt: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: Math.min(Math.max(limit, 1), 100),
      }),
    client,
  );
}

/**
 * Marca un aviso como leído y devuelve su enlace (para ir después). Si no es
 * de esta persona o no existe, devuelve null y no cambia nada.
 */
export async function markNotificationRead(
  member: NotificationsMember,
  id: unknown,
  { client, now = new Date() }: Options = {},
): Promise<{ link: string | null } | null> {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return null;
  return asMe(
    member,
    async (tx) => {
      const found = await tx.notification.findFirst({
        where: { id: parsed.data, userId: member.actor.userId },
        select: { link: true, readAt: true },
      });
      if (!found) return null;
      if (!found.readAt) {
        await tx.notification.update({ where: { id: parsed.data }, data: { readAt: now } });
      }
      return { link: found.link };
    },
    client,
  );
}

/** Marca todas como leídas. Devuelve cuántas cambió. */
export async function markAllRead(
  member: NotificationsMember,
  { client, now = new Date() }: Options = {},
): Promise<number> {
  return asMe(
    member,
    async (tx) =>
      (
        await tx.notification.updateMany({
          where: { userId: member.actor.userId, readAt: null },
          data: { readAt: now },
        })
      ).count,
    client,
  );
}
