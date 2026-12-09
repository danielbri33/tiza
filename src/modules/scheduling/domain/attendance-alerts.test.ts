import { describe, expect, it } from "vitest";

import { unmarkedAlertsDue } from "./attendance-alerts";

const END = new Date("2027-03-10T21:00:00Z");
const after = (hours: number) => new Date(END.getTime() + hours * 3_600_000);

describe("unmarkedAlertsDue", () => {
  it("nada antes de las 2 h (ni durante la clase)", () => {
    expect(unmarkedAlertsDue(END, after(-1))).toEqual([]);
    expect(unmarkedAlertsDue(END, END)).toEqual([]);
    expect(unmarkedAlertsDue(END, after(1.99))).toEqual([]);
  });

  it("desde las 2 h, al profe", () => {
    expect(unmarkedAlertsDue(END, after(2))).toEqual(["teacher"]);
    expect(unmarkedAlertsDue(END, after(23.9))).toEqual(["teacher"]);
  });

  it("al día siguiente, también a la academia", () => {
    expect(unmarkedAlertsDue(END, after(24))).toEqual(["teacher", "staff"]);
    expect(unmarkedAlertsDue(END, after(7 * 24))).toEqual(["teacher", "staff"]);
  });

  it("clases de hace más de 7 días ya no avisan", () => {
    expect(unmarkedAlertsDue(END, after(7 * 24 + 1))).toEqual([]);
  });
});
