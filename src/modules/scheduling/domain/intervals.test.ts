import { describe, expect, it } from "vitest";

import { type Interval, mergeIntervals, overlaps, subtractIntervals } from "./intervals";

const at = (hhmm: string) => new Date(`2026-12-02T${hhmm}:00Z`);
const iv = (from: string, to: string): Interval => ({ startsAt: at(from), endsAt: at(to) });
const show = (list: Interval[]) =>
  list.map(
    (i) => `${i.startsAt.toISOString().slice(11, 16)}-${i.endsAt.toISOString().slice(11, 16)}`,
  );

describe("mergeIntervals", () => {
  it("une los que se solapan o se tocan y ordena", () => {
    expect(
      show(
        mergeIntervals([
          iv("15:00", "16:00"),
          iv("10:00", "12:00"),
          iv("11:00", "13:00"),
          iv("13:00", "14:00"),
        ]),
      ),
    ).toEqual(["10:00-14:00", "15:00-16:00"]);
  });

  it("ignora intervalos vacíos", () => {
    expect(mergeIntervals([iv("10:00", "10:00")])).toEqual([]);
  });
});

describe("subtractIntervals", () => {
  it("abre huecos en la ventana", () => {
    expect(
      show(subtractIntervals([iv("15:00", "21:00")], [iv("17:00", "18:30"), iv("20:00", "22:00")])),
    ).toEqual(["15:00-17:00", "18:30-20:00"]);
  });

  it("un bloqueo que cubre todo deja nada", () => {
    expect(subtractIntervals([iv("15:00", "16:00")], [iv("14:00", "17:00")])).toEqual([]);
  });

  it("lo que no se toca queda igual", () => {
    expect(show(subtractIntervals([iv("15:00", "16:00")], [iv("16:00", "17:00")]))).toEqual([
      "15:00-16:00",
    ]);
  });
});

describe("overlaps", () => {
  it("tocarse en el borde no es solaparse", () => {
    expect(overlaps(iv("10:00", "11:00"), iv("11:00", "12:00"))).toBe(false);
    expect(overlaps(iv("10:00", "11:00"), iv("10:59", "12:00"))).toBe(true);
  });
});
