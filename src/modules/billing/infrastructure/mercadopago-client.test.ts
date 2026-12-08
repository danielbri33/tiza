import { describe, expect, it } from "vitest";

import { GatewayError, mercadoPagoGateway } from "./mercadopago-client";

type Call = { url: string; init: RequestInit };

function fakeFetch(status: number, body: unknown) {
  const calls: Call[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return { impl, calls };
}

const header = (call: Call, name: string) => new Headers(call.init.headers).get(name);

describe("mercadoPagoGateway", () => {
  it("crea la preferencia en CLP y devuelve el enlace de pago", async () => {
    const { impl, calls } = fakeFetch(201, {
      id: "pref-1",
      init_point: "https://www.mercadopago.cl/checkout/v1/redirect?pref_id=pref-1",
    });
    const gateway = mercadoPagoGateway("TEST-token", impl);
    const result = await gateway.createPreference({
      title: "Plan mensual diciembre",
      amount: 85000,
      externalReference: "charge:abc",
      backUrls: { success: "https://x/ok", failure: "https://x/error", pending: "https://x/pend" },
      notificationUrl: "https://x/api/webhooks/mercadopago/org",
      expiresAt: new Date("2026-12-31T03:00:00Z"),
    });
    expect(result).toEqual({
      id: "pref-1",
      checkoutUrl: "https://www.mercadopago.cl/checkout/v1/redirect?pref_id=pref-1",
    });
    expect(calls[0]!.url).toBe("https://api.mercadopago.com/checkout/preferences");
    expect(header(calls[0]!, "Authorization")).toBe("Bearer TEST-token");
    const body = JSON.parse(String(calls[0]!.init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      external_reference: "charge:abc",
      auto_return: "approved",
      items: [{ unit_price: 85000, currency_id: "CLP", quantity: 1 }],
    });
  });

  it("lee un pago", async () => {
    const { impl, calls } = fakeFetch(200, {
      id: 1234567890,
      status: "approved",
      transaction_amount: 85000,
      currency_id: "CLP",
      external_reference: "charge:abc",
      date_approved: "2026-12-05T10:00:00.000-03:00",
    });
    const payment = await mercadoPagoGateway("t", impl).getPayment("1234567890");
    expect(payment).toEqual({
      id: "1234567890",
      status: "approved",
      amount: 85000,
      currency: "CLP",
      externalReference: "charge:abc",
      approvedAt: new Date("2026-12-05T13:00:00.000Z"),
    });
    expect(calls[0]!.url).toBe("https://api.mercadopago.com/v1/payments/1234567890");
  });

  it("reembolsa con clave de idempotencia", async () => {
    const { impl, calls } = fakeFetch(201, { id: 99, amount: 10000, status: "approved" });
    const refund = await mercadoPagoGateway("t", impl).refundPayment("123", 10000, "refund-1");
    expect(refund).toEqual({ id: "99", amount: 10000, status: "approved" });
    expect(header(calls[0]!, "X-Idempotency-Key")).toBe("refund-1");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ amount: 10000 });
  });

  it("un error de la API se informa como GatewayError", async () => {
    const { impl } = fakeFetch(401, { message: "invalid token" });
    await expect(mercadoPagoGateway("t", impl).getPayment("1")).rejects.toBeInstanceOf(
      GatewayError,
    );
  });
});
