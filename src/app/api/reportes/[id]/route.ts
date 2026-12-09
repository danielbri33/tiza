import { NextResponse } from "next/server";

import { requireMember } from "@/lib/current-member";
import { TrackingError } from "@/modules/tracking/application/common";
import { reportDownloadUrl } from "@/modules/tracking/application/monthly-reports";

/** Descarga del PDF de un reporte mensual: revisa permisos y redirige a una URL firmada. */
export async function GET(_request: Request, { params }: RouteContext<"/api/reportes/[id]">) {
  const { id } = await params;
  const { organization, actor } = await requireMember(["owner", "admin", "guardian"]);
  try {
    const url = await reportDownloadUrl({ organizationId: organization.id, actor }, id);
    return NextResponse.redirect(url, {
      status: 303,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof TrackingError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    throw error;
  }
}
