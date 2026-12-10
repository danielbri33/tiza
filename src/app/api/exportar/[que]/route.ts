import { NextResponse } from "next/server";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import { localDateKey } from "@/lib/format";
import {
  exportMonth,
  exportStudents,
  studentsTemplate,
} from "@/modules/integrations/application/exports";
import { IntegrationError } from "@/modules/integrations/application/sheets";

const monthSchema = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);

/**
 * Descargas en .xlsx (admin o dueña): /api/exportar/alumnos,
 * /api/exportar/plantilla y /api/exportar/mes?mes=2026-12.
 */
export async function GET(request: Request, { params }: RouteContext<"/api/exportar/[que]">) {
  const { que } = await params;
  const { organization, actor } = await requireMember(["owner", "admin"]);
  const member = { organizationId: organization.id, actor };
  try {
    if (que === "plantilla") return xlsx(await studentsTemplate(), "plantilla-alumnos");
    if (que === "alumnos") {
      return xlsx(await exportStudents(member), `alumnos-${localDateKey(new Date())}`);
    }
    if (que === "mes") {
      const month = monthSchema.safeParse(new URL(request.url).searchParams.get("mes"));
      if (!month.success) return NextResponse.json({ error: "Mes inválido." }, { status: 400 });
      return xlsx(await exportMonth(member, month.data), `tiza-${month.data}`);
    }
    return NextResponse.json({ error: "Esa exportación no existe." }, { status: 404 });
  } catch (error) {
    if (error instanceof IntegrationError) {
      return NextResponse.json({ error: "No tienes permiso para exportar." }, { status: 403 });
    }
    throw error;
  }
}

const xlsx = (bytes: Uint8Array<ArrayBuffer>, name: string) =>
  new NextResponse(bytes, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}.xlsx"`,
      "Cache-Control": "private, no-store",
    },
  });
