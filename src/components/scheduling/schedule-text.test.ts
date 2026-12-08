import { describe, expect, it } from "vitest";

import { scheduleText } from "./schedule-text";

describe("scheduleText", () => {
  it("junta los días con la misma hora", () => {
    expect(
      scheduleText([
        { weekday: 2, startLocal: "17:00" },
        { weekday: 0, startLocal: "17:00" },
      ]),
    ).toBe("lun y mié · 17:00");
  });

  it("muestra cada día si las horas cambian", () => {
    expect(
      scheduleText([
        { weekday: 5, startLocal: "10:00" },
        { weekday: 0, startLocal: "17:00" },
      ]),
    ).toBe("lun 17:00, sáb 10:00");
  });

  it("sin bloques", () => {
    expect(scheduleText([])).toBe("Sin horario");
  });
});
