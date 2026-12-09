import { describe, expect, it } from "vitest";

import { errorText, OUTBOX_MAX_ATTEMPTS, retryPlan } from "./outbox";

const NOW = new Date("2027-01-01T12:00:00Z");
const minutesLater = (plan: ReturnType<typeof retryPlan>) =>
  plan.status === "pending" ? (plan.nextAttemptAt.getTime() - NOW.getTime()) / 60_000 : null;

describe("retryPlan", () => {
  it("espera 1, 2, 4, 8… minutos", () => {
    expect([1, 2, 3, 4, 5].map((a) => minutesLater(retryPlan(a, NOW)))).toEqual([1, 2, 4, 8, 16]);
  });

  it("no espera más de 1 hora", () => {
    expect(minutesLater(retryPlan(7, NOW))).toBe(60);
  });

  it("al llegar al máximo de intentos, queda fallido", () => {
    expect(retryPlan(OUTBOX_MAX_ATTEMPTS, NOW)).toEqual({ status: "failed" });
    expect(retryPlan(OUTBOX_MAX_ATTEMPTS + 3, NOW)).toEqual({ status: "failed" });
  });

  it("un valor raro (0) se trata como el primer intento", () => {
    expect(minutesLater(retryPlan(0, NOW))).toBe(1);
  });
});

describe("errorText", () => {
  it("usa el mensaje del error y lo recorta", () => {
    expect(errorText(new Error("Resend caído"))).toBe("Resend caído");
    expect(errorText("x".repeat(900))).toHaveLength(500);
    expect(errorText(new Error(""))).toBe("Error desconocido");
  });
});
