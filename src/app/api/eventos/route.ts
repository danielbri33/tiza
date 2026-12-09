import { requireMember } from "@/lib/current-member";
import { activityStream, recentActivity } from "@/modules/notifications/application/activity";
import { parseEventId } from "@/modules/notifications/domain/activity";

/**
 * Actividad en vivo del espacio (Server-Sent Events), para la dueña y los admin.
 * Parte desde Last-Event-ID (reconexión del navegador), desde ?after= (primer
 * conexión, con el último id que pintó la página) o, si no hay, desde ahora.
 */
export async function GET(request: Request) {
  const { organization, actor } = await requireMember(["owner", "admin"]);
  const member = { organizationId: organization.id, actor };

  const cursor =
    parseEventId(request.headers.get("last-event-id")) ??
    parseEventId(new URL(request.url).searchParams.get("after")) ??
    BigInt((await recentActivity(member, { limit: 0 })).lastId);

  return new Response(activityStream(member, cursor, { signal: request.signal }), {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "private, no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
