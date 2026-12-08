import { describe, expect, it } from "vitest";

import { wallTimeCL } from "./format-wall";

describe("wallTimeCL", () => {
  it("en horario de verano resta 3 horas", () => {
    expect(wallTimeCL(new Date("2026-12-07T20:00:00Z"))).toBe("2026-12-07T17:00:00");
  });

  it("en horario de invierno resta 4 horas", () => {
    expect(wallTimeCL(new Date("2026-07-07T20:00:00Z"))).toBe("2026-07-07T16:00:00");
  });

  it("cambia de día si en UTC ya es mañana", () => {
    expect(wallTimeCL(new Date("2026-12-08T01:30:00Z"))).toBe("2026-12-07T22:30:00");
  });
});
