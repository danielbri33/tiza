import { describe, expect, it } from "vitest";

import { findOverlappingRule, type FreeSlotsInput, freeSlots, localToUtc } from "./availability";

/** Lunes 7 de diciembre de 2026 (verano: Chile = UTC-3). */
const MONDAY = { from: new Date("2026-12-07T03:00:00Z"), to: new Date("2026-12-08T03:00:00Z") };

const base: FreeSlotsInput = {
  rules: [
    { weekday: 0, startLocal: "15:00", endLocal: "18:00", validFrom: null, validUntil: null },
  ],
  exceptions: [],
  busy: [],
  holidays: [],
  ...MONDAY,
  durationMinutes: 60,
  stepMinutes: 60,
  now: new Date("2026-12-01T00:00:00Z"),
};

/** Horas locales de Chile ("HH:mm") de cada horario libre. */
const local = (input: Partial<FreeSlotsInput>) =>
  freeSlots({ ...base, ...input }).map((s) =>
    s.startsAt.toLocaleTimeString("es-CL", {
      timeZone: "America/Santiago",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }),
  );

const utc = (iso: string) => new Date(iso);

describe("freeSlots", () => {
  it("parte la ventana semanal en horarios del largo de la clase", () => {
    expect(local({})).toEqual(["15:00", "16:00", "17:00"]);
  });

  it("con pasos más cortos ofrece más inicios", () => {
    expect(local({ stepMinutes: 30, durationMinutes: 90 })).toEqual([
      "15:00",
      "15:30",
      "16:00",
      "16:30",
    ]);
  });

  it("descuenta clases y horarios retenidos", () => {
    const busy = [{ startsAt: utc("2026-12-07T19:00:00Z"), endsAt: utc("2026-12-07T20:00:00Z") }]; // 16:00-17:00
    expect(local({ busy })).toEqual(["15:00", "17:00"]);
  });

  it("una clase de 90 min no cabe en un hueco de 60", () => {
    const busy = [{ startsAt: utc("2026-12-07T19:00:00Z"), endsAt: utc("2026-12-07T20:00:00Z") }];
    expect(local({ busy, durationMinutes: 90, stepMinutes: 30 })).toEqual([]);
  });

  it("un bloqueo (excepción unavailable) quita horas", () => {
    const exceptions = [
      {
        kind: "unavailable" as const,
        startsAt: utc("2026-12-07T18:00:00Z"),
        endsAt: utc("2026-12-07T19:30:00Z"),
      },
    ];
    expect(local({ exceptions })).toEqual(["16:30"]);
  });

  it("horas extra (excepción extra) se suman, también en días sin regla", () => {
    const exceptions = [
      {
        kind: "extra" as const,
        startsAt: utc("2026-12-07T21:00:00Z"),
        endsAt: utc("2026-12-07T23:00:00Z"),
      }, // 18:00-20:00
    ];
    expect(local({ exceptions })).toEqual(["15:00", "16:00", "17:00", "18:00", "19:00"]);
  });

  it("en feriado no aplican las reglas semanales", () => {
    expect(local({ holidays: ["2026-12-07"] })).toEqual([]);
  });

  it("respeta la vigencia de la regla", () => {
    const rule = base.rules[0]!;
    expect(local({ rules: [{ ...rule, validFrom: "2026-12-14" }] })).toEqual([]);
    expect(local({ rules: [{ ...rule, validUntil: "2026-12-07" }] })).toHaveLength(3);
  });

  it("no ofrece horarios que ya empezaron", () => {
    expect(local({ now: utc("2026-12-07T18:30:00Z") })).toEqual(["16:00", "17:00"]); // ahora 15:30
  });

  it("solo devuelve horarios dentro del rango pedido", () => {
    expect(local({ to: utc("2026-12-07T19:30:00Z") })).toEqual(["15:00"]);
  });

  it("usa la hora de Chile también en invierno (UTC-4)", () => {
    const slots = freeSlots({
      ...base,
      from: new Date("2026-06-01T04:00:00Z"),
      to: new Date("2026-06-02T04:00:00Z"),
      now: new Date("2026-05-01T00:00:00Z"),
    });
    expect(slots[0]?.startsAt.toISOString()).toBe("2026-06-01T19:00:00.000Z");
  });
});

describe("localToUtc", () => {
  it("convierte la hora de Chile según la fecha (verano e invierno)", () => {
    expect(localToUtc("2026-12-07", "15:00").toISOString()).toBe("2026-12-07T18:00:00.000Z");
    expect(localToUtc("2026-06-01", "15:00").toISOString()).toBe("2026-06-01T19:00:00.000Z");
  });
});

describe("findOverlappingRule", () => {
  it("detecta dos bloques del mismo día que se pisan", () => {
    expect(
      findOverlappingRule([
        { weekday: 2, startLocal: "15:00", endLocal: "18:00" },
        { weekday: 2, startLocal: "17:00", endLocal: "19:00" },
      ]),
    ).toBe(2);
  });

  it("bloques seguidos o en días distintos están bien", () => {
    expect(
      findOverlappingRule([
        { weekday: 2, startLocal: "15:00", endLocal: "17:00" },
        { weekday: 2, startLocal: "17:00", endLocal: "19:00" },
        { weekday: 3, startLocal: "16:00", endLocal: "18:00" },
      ]),
    ).toBeNull();
  });
});
