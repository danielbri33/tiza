import { describe, expect, it } from "vitest";

import { activityItem, parseEventId, sseMessage } from "./activity";

const at = new Date("2027-05-02T15:00:00Z");

describe("activityItem", () => {
  it("rotula los eventos conocidos y toma el monto si viene", () => {
    expect(
      activityItem({
        id: 42n,
        type: "payment.received",
        payload: { amount: 45000 },
        createdAt: at,
      }),
    ).toEqual({
      id: "42",
      type: "payment.received",
      label: "Pago recibido",
      amount: 45000,
      at: "2027-05-02T15:00:00.000Z",
    });
  });

  it("no muestra eventos internos ni tipos desconocidos", () => {
    for (const type of ["payment.reminder", "attendance.missing_alerted", "toString", "x"]) {
      expect(activityItem({ id: 1n, type, payload: {}, createdAt: at })).toBeNull();
    }
  });

  it("ignora montos raros", () => {
    for (const amount of [-5, 0, 1.5, "1000", null]) {
      expect(
        activityItem({ id: 1n, type: "package.sold", payload: { amount }, createdAt: at })!.amount,
      ).toBeNull();
    }
    expect(
      activityItem({ id: 1n, type: "package.sold", payload: null, createdAt: at })!.amount,
    ).toBeNull();
  });
});

describe("parseEventId", () => {
  it("acepta enteros positivos", () => {
    expect(parseEventId("1")).toBe(1n);
    expect(parseEventId("9223372036854775807")).toBe(9223372036854775807n);
  });

  it("rechaza lo demás", () => {
    for (const value of [
      null,
      undefined,
      "",
      "0",
      "-1",
      "1.5",
      "abc",
      "1e3",
      " 1",
      "9223372036854775808",
    ]) {
      expect(parseEventId(value)).toBeNull();
    }
  });
});

describe("sseMessage", () => {
  it("escribe id y datos en JSON, terminado en línea en blanco", () => {
    expect(sseMessage("7", { a: 1 })).toBe('id: 7\ndata: {"a":1}\n\n');
  });

  it("JSON nunca deja saltos de línea crudos (no rompe el formato)", () => {
    expect(sseMessage("7", { t: "a\nb" })).toBe('id: 7\ndata: {"t":"a\\nb"}\n\n');
  });
});
