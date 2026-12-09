import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { requireMember } from "@/lib/current-member";
import { formatDateTimeCL } from "@/lib/format";
import { cn } from "@/lib/utils";
import { listNotifications } from "@/modules/notifications/application/notifications";

import { markAllReadAction, openNotificationAction } from "./actions";

export const metadata: Metadata = { title: "Notificaciones · Tiza" };

export default function NotificationsPage() {
  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Notificaciones</h1>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  const { organization, actor } = await requireMember([
    "owner",
    "admin",
    "teacher",
    "guardian",
    "student",
  ]);
  await connection();
  const items = await listNotifications({ organizationId: organization.id, actor });
  if (items.length === 0) {
    return <p className="text-muted-foreground">No tienes notificaciones.</p>;
  }
  const unread = items.filter((n) => !n.readAt).length;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {unread === 0 ? "Todo leído." : unread === 1 ? "1 sin leer." : `${unread} sin leer.`}
        </p>
        {unread > 0 && (
          <form action={markAllReadAction}>
            <Button type="submit" variant="outline" className="h-10">
              Marcar todas como leídas
            </Button>
          </form>
        )}
      </div>
      <ul className="flex flex-col divide-y rounded-lg border">
        {items.map((n) => (
          <li
            key={n.id}
            className={cn(
              "flex flex-col gap-2 p-4 sm:flex-row sm:items-start",
              !n.readAt && "bg-primary/5",
            )}
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p className="flex items-center gap-2 font-medium">
                {!n.readAt && (
                  <>
                    <span className="size-2 shrink-0 rounded-full bg-primary" aria-hidden />
                    <span className="sr-only">Sin leer:</span>
                  </>
                )}
                {n.title}
              </p>
              {n.body && <p className="text-sm">{n.body}</p>}
              <p className="text-xs text-muted-foreground">{formatDateTimeCL(n.createdAt)}</p>
            </div>
            <form action={openNotificationAction} className="flex shrink-0 flex-wrap gap-2">
              <input type="hidden" name="id" value={n.id} />
              {n.link && (
                <Button type="submit" name="intent" value="open" className="h-10">
                  Ver<span className="sr-only">: {n.title}</span>
                </Button>
              )}
              {!n.readAt && (
                <Button type="submit" name="intent" value="read" variant="outline" className="h-10">
                  Marcar como leída<span className="sr-only">: {n.title}</span>
                </Button>
              )}
            </form>
          </li>
        ))}
      </ul>
    </>
  );
}
