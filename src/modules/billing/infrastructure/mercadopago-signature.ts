import { hmacSha256Hex, safeEqual } from "@/lib/crypto";

export type SignatureInput = {
  /** Header x-signature: "ts=1704908010,v1=618c…". */
  xSignature: string | null;
  /** Header x-request-id. */
  xRequestId: string | null;
  /** Query param data.id de la URL de la notificación. */
  dataId: string | null;
  /** Clave secreta de Webhooks de la aplicación (Tus integraciones). */
  secret: string;
};

/** Lee "ts=…,v1=…" (en cualquier orden, con o sin espacios). */
export function parseSignatureHeader(header: string): { ts: string; v1: string } | null {
  const parts = new Map<string, string>();
  for (const piece of header.split(",")) {
    const [key, ...rest] = piece.split("=");
    if (key && rest.length) parts.set(key.trim(), rest.join("=").trim());
  }
  const ts = parts.get("ts");
  const v1 = parts.get("v1");
  return ts && v1 ? { ts, v1 } : null;
}

/**
 * Manifest firmado según la documentación de Mercado Pago:
 *   id:[data.id];request-id:[x-request-id];ts:[ts];
 * data.id va en minúsculas; si data.id o x-request-id faltan, se omite su parte.
 */
export function signatureManifest(dataId: string | null, xRequestId: string | null, ts: string) {
  let manifest = "";
  if (dataId) manifest += `id:${dataId.toLowerCase()};`;
  if (xRequestId) manifest += `request-id:${xRequestId};`;
  return `${manifest}ts:${ts};`;
}

/**
 * ¿La notificación la firmó Mercado Pago con nuestra clave? HMAC-SHA256 en
 * hexadecimal, comparado en tiempo constante. Las repeticiones de una misma
 * notificación se descartan aparte (webhook_events es UNIQUE).
 */
export function verifyMercadoPagoSignature(input: SignatureInput): boolean {
  if (!input.xSignature || !input.secret) return false;
  const parsed = parseSignatureHeader(input.xSignature);
  if (!parsed) return false;
  const expected = hmacSha256Hex(
    input.secret,
    signatureManifest(input.dataId, input.xRequestId, parsed.ts),
  );
  return safeEqual(expected, parsed.v1.toLowerCase());
}

/** Firma una notificación como lo haría Mercado Pago (para tests y simulaciones locales). */
export function signForTests(
  secret: string,
  dataId: string,
  xRequestId: string,
  ts: string,
): string {
  return `ts=${ts},v1=${hmacSha256Hex(secret, signatureManifest(dataId, xRequestId, ts))}`;
}
