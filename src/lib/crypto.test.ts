import { randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import { decryptSecret, encryptSecret, hmacSha256Hex, safeEqual } from "./crypto";

const key = randomBytes(32).toString("base64");

describe("encryptSecret / decryptSecret", () => {
  it("cifra y descifra", () => {
    const sealed = encryptSecret("APP_USR-123", "org-1", key);
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain("APP_USR-123");
    expect(decryptSecret(sealed, "org-1", key)).toBe("APP_USR-123");
  });

  it("cada cifrado es distinto (IV aleatorio)", () => {
    expect(encryptSecret("x", "org-1", key)).not.toBe(encryptSecret("x", "org-1", key));
  });

  it("no se puede descifrar con el contexto de otro espacio", () => {
    const sealed = encryptSecret("secreto", "org-1", key);
    expect(() => decryptSecret(sealed, "org-2", key)).toThrow();
  });

  it("detecta si alguien modificó el texto cifrado", () => {
    const sealed = encryptSecret("secreto", "org-1", key);
    const parts = sealed.split(".");
    const tampered = Buffer.from(parts[3]!, "base64url");
    tampered[0] = tampered[0]! ^ 1;
    parts[3] = tampered.toString("base64url");
    expect(() => decryptSecret(parts.join("."), "org-1", key)).toThrow();
  });

  it("no descifra con otra clave", () => {
    const sealed = encryptSecret("secreto", "org-1", key);
    expect(() => decryptSecret(sealed, "org-1", randomBytes(32).toString("base64"))).toThrow();
  });

  it("exige una clave de 32 bytes", () => {
    expect(() => encryptSecret("x", "org-1", randomBytes(16).toString("base64"))).toThrow(
      /32 bytes/,
    );
  });
});

describe("hmacSha256Hex / safeEqual", () => {
  it("calcula el HMAC conocido", () => {
    // Vector del RFC 4231, caso 2.
    expect(hmacSha256Hex("Jefe", "what do ya want for nothing?")).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    );
  });

  it("compara firmas", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});
