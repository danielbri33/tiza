import { Bell } from "lucide-react";
import Link from "next/link";

import type { Actor } from "@/modules/identity/domain/permissions";
import { unreadCount } from "@/modules/notifications/application/notifications";
import { badgeLabel, bellLabel } from "@/modules/notifications/domain/notifications";

/** Campanita con el número de avisos sin leer. Lleva a /notificaciones. */
export async function NotificationBell({
  organizationId,
  actor,
}: {
  organizationId: string;
  actor: Actor;
}) {
  const unread = await unreadCount({ organizationId, actor });
  const badge = badgeLabel(unread);
  return (
    <Link
      href="/notificaciones"
      aria-label={bellLabel(unread)}
      className="relative inline-flex size-10 shrink-0 items-center justify-center rounded-md border bg-background hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
    >
      <Bell className="size-5" aria-hidden />
      {badge && (
        <span
          aria-hidden
          className="absolute -top-1.5 -right-1.5 min-w-5 rounded-full bg-destructive px-1 text-center text-xs leading-5 font-semibold text-white"
        >
          {badge}
        </span>
      )}
    </Link>
  );
}

/** Mientras carga el número: la campanita sin número (mismo tamaño). */
export function NotificationBellFallback() {
  return (
    <Link
      href="/notificaciones"
      aria-label="Notificaciones"
      className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border bg-background"
    >
      <Bell className="size-5" aria-hidden />
    </Link>
  );
}
