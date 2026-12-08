import { z } from "zod";

/**
 * Lo que Tiza necesita de una pasarela de pagos. Los casos de uso dependen de
 * esta interfaz y no de Mercado Pago: en los tests se usa una pasarela falsa,
 * y otro proveedor (Flow, Webpay…) sería otro adaptador.
 */
export interface PaymentGateway {
  createPreference(input: PreferenceInput): Promise<{ id: string; checkoutUrl: string }>;
  getPayment(paymentId: string): Promise<GatewayPayment>;
  refundPayment(
    paymentId: string,
    amount: number,
    idempotencyKey: string,
  ): Promise<{ id: string; amount: number; status: string }>;
}

export type PreferenceInput = {
  title: string;
  /** CLP enteros. */
  amount: number;
  /** Lo que identifica qué se paga ("charge:<id>", "balance:<alumno>"…). */
  externalReference: string;
  backUrls: { success: string; failure: string; pending: string };
  notificationUrl: string;
  /** Hasta cuándo se puede pagar con esta preferencia. */
  expiresAt: Date;
  payerEmail?: string;
};

export type GatewayPayment = {
  id: string;
  /** approved, pending, in_process, rejected, cancelled, refunded, charged_back… */
  status: string;
  amount: number;
  currency: string;
  externalReference: string | null;
  approvedAt: Date | null;
};

const API = "https://api.mercadopago.com";

const preferenceResponse = z.object({
  id: z.string(),
  init_point: z.string().url().optional(),
  sandbox_init_point: z.string().url().optional(),
});

const paymentResponse = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  status: z.string(),
  transaction_amount: z.number(),
  currency_id: z.string(),
  external_reference: z.string().nullable().optional(),
  date_approved: z.string().nullable().optional(),
});

const refundResponse = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  amount: z.number(),
  status: z.string(),
});

export class GatewayError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "GatewayError";
  }
}

/** Cliente de la API REST de Mercado Pago (sin SDK: solo tres llamadas). */
export function mercadoPagoGateway(
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
): PaymentGateway {
  async function call<T>(
    path: string,
    schema: z.ZodType<T>,
    init: { method: "GET" | "POST"; body?: unknown; idempotencyKey?: string },
  ): Promise<T> {
    const response = await fetchImpl(`${API}${path}`, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        ...(init.idempotencyKey ? { "X-Idempotency-Key": init.idempotencyKey } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      throw new GatewayError(
        `Mercado Pago respondió ${response.status} en ${path}`,
        response.status,
      );
    }
    return schema.parse(await response.json());
  }

  return {
    async createPreference(input) {
      const pref = await call("/checkout/preferences", preferenceResponse, {
        method: "POST",
        body: {
          items: [
            {
              id: input.externalReference,
              title: input.title,
              quantity: 1,
              unit_price: input.amount,
              currency_id: "CLP",
            },
          ],
          external_reference: input.externalReference,
          back_urls: input.backUrls,
          auto_return: "approved",
          notification_url: input.notificationUrl,
          expires: true,
          expiration_date_to: input.expiresAt.toISOString(),
          ...(input.payerEmail ? { payer: { email: input.payerEmail } } : {}),
        },
      });
      const checkoutUrl = pref.init_point ?? pref.sandbox_init_point;
      if (!checkoutUrl) throw new GatewayError("Mercado Pago no devolvió el enlace de pago.");
      return { id: pref.id, checkoutUrl };
    },

    async getPayment(paymentId) {
      const p = await call(`/v1/payments/${encodeURIComponent(paymentId)}`, paymentResponse, {
        method: "GET",
      });
      return {
        id: p.id,
        status: p.status,
        amount: p.transaction_amount,
        currency: p.currency_id,
        externalReference: p.external_reference ?? null,
        approvedAt: p.date_approved ? new Date(p.date_approved) : null,
      };
    },

    async refundPayment(paymentId, amount, idempotencyKey) {
      return call(`/v1/payments/${encodeURIComponent(paymentId)}/refunds`, refundResponse, {
        method: "POST",
        body: { amount },
        idempotencyKey,
      });
    },
  };
}
