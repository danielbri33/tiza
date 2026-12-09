"use client";

import { useEffect, useState } from "react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCLP, formatDateTimeCL } from "@/lib/format";
import type { ActivityItem } from "@/modules/notifications/domain/activity";

const MAX_ITEMS = 15;

type Status = "connecting" | "live" | "reconnecting";

const STATUS_TEXT: Record<Status, string> = {
  connecting: "Conectando…",
  live: "En vivo",
  reconnecting: "Reconectando…",
};

/**
 * Actividad del espacio que llega sola (SSE). Parte con lo que pintó el
 * servidor y se conecta desde `lastId`; si se corta, EventSource reconecta
 * con Last-Event-ID y no se pierde nada.
 */
export function LiveActivity({ initial, lastId }: { initial: ActivityItem[]; lastId: string }) {
  const [items, setItems] = useState(initial);
  const [status, setStatus] = useState<Status>("connecting");

  useEffect(() => {
    const source = new EventSource(`/api/eventos?after=${encodeURIComponent(lastId)}`);
    source.onopen = () => setStatus("live");
    source.onerror = () => setStatus("reconnecting");
    source.onmessage = (message: MessageEvent<string>) => {
      const data = JSON.parse(message.data) as ActivityItem | { type: "cursor" };
      if (data.type === "cursor" || !("label" in data)) return;
      setItems((current) =>
        current.some((i) => i.id === data.id) ? current : [data, ...current].slice(0, MAX_ITEMS),
      );
    };
    return () => source.close();
  }, [lastId]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Actividad en vivo
          <span className="flex items-center gap-1.5 text-sm font-normal text-muted-foreground">
            <span
              aria-hidden="true"
              className={`size-2 rounded-full ${status === "live" ? "bg-green-600" : "bg-amber-500"}`}
            />
            {STATUS_TEXT[status]}
          </span>
        </CardTitle>
        <CardDescription>Reservas, pagos, asistencia y más, apenas pasan.</CardDescription>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">Todavía no hay actividad.</p>
        ) : (
          <ul className="flex flex-col divide-y" aria-live="polite" aria-relevant="additions">
            {items.map((item) => (
              <li key={item.id} className="flex items-baseline justify-between gap-3 py-2">
                <span className="font-medium">
                  {item.label}
                  {item.amount !== null && (
                    <span className="font-normal text-muted-foreground">
                      {" "}
                      · {formatCLP(item.amount)}
                    </span>
                  )}
                </span>
                <time dateTime={item.at} className="shrink-0 text-sm text-muted-foreground">
                  {formatDateTimeCL(new Date(item.at))}
                </time>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
