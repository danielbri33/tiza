import { afterEach, describe, expect, it, vi } from "vitest";

import {
  consoleSender,
  defaultSender,
  type Email,
  EmailError,
  type ResendLike,
  resendSender,
} from "./email";
import { emailEnv } from "./env";

const email: Email = { to: "apoderada@ejemplo.cl", subject: "Hola", text: "Texto" };

const fakeResend = (error: { message: string } | null = null) => {
  const send = vi.fn<ResendLike["emails"]["send"]>(async () =>
    error ? { data: null, error } : { data: { id: "re_1" }, error: null },
  );
  return { client: { emails: { send } } satisfies ResendLike, send };
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("resendSender", () => {
  it("manda remitente, destinatario, asunto, texto, HTML y la clave de idempotencia", async () => {
    const { client, send } = fakeResend();
    await resendSender(client, "Tiza <hola@tiza.cl>")(
      { ...email, html: "<p>Texto</p>" },
      { idempotencyKey: "org:clave" },
    );
    expect(send).toHaveBeenCalledWith(
      {
        from: "Tiza <hola@tiza.cl>",
        to: "apoderada@ejemplo.cl",
        subject: "Hola",
        text: "Texto",
        html: "<p>Texto</p>",
      },
      { idempotencyKey: "org:clave" },
    );
  });

  it("sin HTML ni clave no los manda", async () => {
    const { client, send } = fakeResend();
    await resendSender(client, "Tiza <hola@tiza.cl>")(email);
    expect(send.mock.calls[0]![0]).not.toHaveProperty("html");
    expect(send.mock.calls[0]![1]).toBeUndefined();
  });

  it("si Resend responde con error, lanza EmailError", async () => {
    const { client } = fakeResend({ message: "dominio no verificado" });
    await expect(resendSender(client, "x <a@b.cl>")(email)).rejects.toBeInstanceOf(EmailError);
    await expect(resendSender(client, "x <a@b.cl>")(email)).rejects.toThrow(
      /dominio no verificado/,
    );
  });
});

describe("configuración", () => {
  it("sin RESEND_API_KEY usa la terminal", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    expect(defaultSender()).toBe(consoleSender);
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    await consoleSender(email);
    expect(log.mock.calls[0]![0]).toContain("Para:   apoderada@ejemplo.cl");
  });

  it("con RESEND_API_KEY usa Resend; el remitente tiene un valor por defecto", () => {
    vi.stubEnv("RESEND_API_KEY", "re_prueba");
    vi.stubEnv("EMAIL_FROM", "");
    expect(defaultSender()).not.toBe(consoleSender);
    expect(emailEnv()).toEqual({ apiKey: "re_prueba", from: "Tiza <onboarding@resend.dev>" });
    vi.stubEnv("EMAIL_FROM", "Tiza <no-responder@tiza.cl>");
    expect(emailEnv().from).toBe("Tiza <no-responder@tiza.cl>");
  });
});
