import { NextResponse } from "next/server";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import { payrollPdf } from "@/modules/payroll/application/exports";

/** PDF de una liquidación. Mismos permisos que su detalle. */
export async function GET(
  _request: Request,
  { params }: RouteContext<"/api/liquidaciones/[id]/pdf">,
) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return NextResponse.json({ error: "No encontrada." }, { status: 404 });

  const { organization, actor } = await requireMember(["owner", "admin", "teacher"]);
  const result = await payrollPdf({ organizationId: organization.id, actor }, id.data, {
    organizationName: organization.name,
  });
  if (!result) return NextResponse.json({ error: "No encontrada." }, { status: 404 });

  return new NextResponse(new Uint8Array(result.pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${result.filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
