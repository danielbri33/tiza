import { NextResponse } from "next/server";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import { PayrollError } from "@/modules/payroll/application/common";
import { periodCsv } from "@/modules/payroll/application/exports";

const querySchema = z.object({ mes: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });

/** CSV con las liquidaciones de un mes (admin o dueña). */
export async function GET(request: Request) {
  const query = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return NextResponse.json({ error: "Mes inválido." }, { status: 400 });

  const { organization, actor } = await requireMember(["owner", "admin"]);
  try {
    const csv = await periodCsv({ organizationId: organization.id, actor }, query.data.mes);
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="liquidaciones-${query.data.mes}.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof PayrollError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    throw error;
  }
}
