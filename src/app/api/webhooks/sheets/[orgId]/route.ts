import { handleSheetWebhook } from "@/modules/integrations/application/sheet-webhook";

/**
 * Filas de la pestaña Alumnos que envía el Apps Script (apps-script/Code.gs),
 * firmadas con la clave del espacio. Responde qué escribir en "Estado".
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ orgId: string }> },
): Promise<Response> {
  const { orgId } = await params;
  const result = await handleSheetWebhook(orgId, {
    timestamp: request.headers.get("x-tiza-timestamp"),
    signature: request.headers.get("x-tiza-signature"),
    rawBody: await request.text(),
  });
  return Response.json(result.body, { status: result.status });
}
