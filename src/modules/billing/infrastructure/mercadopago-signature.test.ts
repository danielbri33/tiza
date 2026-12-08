import { describe, expect, it } from "vitest";

import { hmacSha256Hex } from "@/lib/crypto";

import {
  parseSignatureHeader,
  signatureManifest,
  signForTests,
  verifyMercadoPagoSignature,
} from "./mercadopago-signature";

const secret = "clave-secreta-de-prueba";
const base = { xRequestId: "bb56a2f1-6aae-46ac-982e-9dcd3581d08e", dataId: "123456", secret };

describe("parseSignatureHeader", () => {
  it("lee ts y v1", () => {
    expect(parseSignatureHeader("ts=1704908010,v1=abc123")).toEqual({
      ts: "1704908010",
      v1: "abc123",
    });
  });

  it("acepta espacios y otro orden", () => {
    expect(parseSignatureHeader(" v1=abc , ts=1 ")).toEqual({ ts: "1", v1: "abc" });
  });

  it("devuelve null si falta algo", () => {
    expect(parseSignatureHeader("ts=1")).toBeNull();
    expect(parseSignatureHeader("basura")).toBeNull();
  });
});

describe("signatureManifest", () => {
  it("sigue la plantilla de la documentación", () => {
    expect(signatureManifest("123", "req-1", "99")).toBe("id:123;request-id:req-1;ts:99;");
  });

  it("pasa data.id a minúsculas", () => {
    expect(signatureManifest("ORD01JQ4S4KY8", "r", "1")).toBe(
      "id:ord01jq4s4ky8;request-id:r;ts:1;",
    );
  });

  it("omite lo que no viene", () => {
    expect(signatureManifest(null, "r", "1")).toBe("request-id:r;ts:1;");
    expect(signatureManifest("1", null, "1")).toBe("id:1;ts:1;");
  });
});

describe("verifyMercadoPagoSignature", () => {
  const ts = "1704908010";
  const valid = signForTests(secret, base.dataId, base.xRequestId, ts);

  it("acepta una firma válida", () => {
    expect(valid).toBe(
      `ts=${ts},v1=${hmacSha256Hex(secret, `id:123456;request-id:${base.xRequestId};ts:${ts};`)}`,
    );
    expect(verifyMercadoPagoSignature({ ...base, xSignature: valid })).toBe(true);
  });

  it("rechaza si cambia el id del pago", () => {
    expect(verifyMercadoPagoSignature({ ...base, dataId: "999", xSignature: valid })).toBe(false);
  });

  it("rechaza si cambia el request-id o el ts", () => {
    expect(verifyMercadoPagoSignature({ ...base, xRequestId: "otro", xSignature: valid })).toBe(
      false,
    );
    expect(
      verifyMercadoPagoSignature({ ...base, xSignature: valid.replace(`ts=${ts}`, "ts=1") }),
    ).toBe(false);
  });

  it("rechaza con otra clave", () => {
    expect(verifyMercadoPagoSignature({ ...base, secret: "otra", xSignature: valid })).toBe(false);
  });

  it("rechaza sin header o con header roto", () => {
    expect(verifyMercadoPagoSignature({ ...base, xSignature: null })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...base, xSignature: "v1=abc" })).toBe(false);
  });

  it("rechaza si no hay clave configurada", () => {
    expect(verifyMercadoPagoSignature({ ...base, secret: "", xSignature: valid })).toBe(false);
  });
});
