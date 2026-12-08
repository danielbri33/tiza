import { handleMercadoPagoWebhook } from "@/modules/billing/application/payments";

/**
 * Avisos de Mercado Pago para un espacio. La firma se verifica con la clave
 * de ese espacio; el pago se consulta en la API antes de registrarlo.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ orgId: string }> },
): Promise<Response> {
  const { orgId } = await params;
  const url = new URL(request.url);
  const result = await handleMercadoPagoWebhook(orgId, {
    xSignature: request.headers.get("x-signature"),
    xRequestId: request.headers.get("x-request-id"),
    queryDataId: url.searchParams.get("data.id") ?? url.searchParams.get("id"),
    rawBody: await request.text(),
  });
  return new Response(result.body, { status: result.status });
}
