import { NextResponse } from "next/server";

import { requireMember } from "@/lib/current-member";
import { FileError, fileDownloadUrl } from "@/modules/files/application/files";

/**
 * Descarga: revisa permisos y redirige a una URL firmada recién hecha (10 min).
 * Los enlaces de la app apuntan aquí, así nunca quedan URLs firmadas vencidas
 * en una página abierta.
 */
export async function GET(_request: Request, { params }: RouteContext<"/api/archivos/[id]">) {
  const { id } = await params;
  const { organization, actor } = await requireMember([
    "owner",
    "admin",
    "teacher",
    "guardian",
    "student",
  ]);
  try {
    const url = await fileDownloadUrl({ organizationId: organization.id, actor }, id);
    return NextResponse.redirect(url, {
      status: 303,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof FileError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    throw error;
  }
}
