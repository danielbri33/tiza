import { describe, expect, it } from "vitest";

import { dueDateOf, monthlyCharge, nextPeriod, parsePeriod, periodBounds } from "./monthly-charge";

/** Grupo A en diciembre 2026: lunes y miércoles, 9 clases. */
const december = [
  "2026-12-02",
  "2026-12-07",
  "2026-12-09",
  "2026-12-14",
  "2026-12-16",
  "2026-12-21",
  "2026-12-23",
  "2026-12-28",
  "2026-12-30",
];
const base = {
  price: 85000,
  lessonDates: december,
  enrollmentStartsOn: "2026-03-02",
  enrollmentEndsOn: null,
  discountsBp: [],
};

describe("período", () => {
  it("lee YYYY-MM y rechaza otros formatos", () => {
    expect(parsePeriod("2026-12")).toEqual({ year: 2026, month: 12 });
    expect(() => parsePeriod("2026-13")).toThrow(RangeError);
    expect(() => parsePeriod("2026-1")).toThrow(RangeError);
  });

  it("conoce el último día de cada mes", () => {
    expect(periodBounds("2027-02")).toEqual({ first: "2027-02-01", last: "2027-02-28" });
    expect(periodBounds("2028-02").last).toBe("2028-02-29");
  });

  it("el vencimiento no se sale del mes", () => {
    expect(dueDateOf("2026-12", 5)).toBe("2026-12-05");
    expect(dueDateOf("2027-02", 31)).toBe("2027-02-28");
  });

  it("pasa al año siguiente en diciembre", () => {
    expect(nextPeriod("2026-12")).toBe("2027-01");
    expect(nextPeriod("2027-01")).toBe("2027-02");
  });
});

describe("monthlyCharge", () => {
  it("mes completo sin descuento", () => {
    expect(monthlyCharge(base)).toEqual({
      lessonsInMonth: 9,
      lessonsCharged: 9,
      gross: 85000,
      discountBp: 0,
      discount: 0,
      net: 85000,
    });
  });

  it("entra a mitad de mes: solo las clases que quedan (incluye el día de entrada)", () => {
    // Desde el miércoles 16: quedan 16, 21, 23, 28 y 30 → 5 de 9.
    const charge = monthlyCharge({ ...base, enrollmentStartsOn: "2026-12-16" });
    expect(charge).toMatchObject({ lessonsCharged: 5, gross: 47222, net: 47222 });
  });

  it("sale a mitad de mes: solo hasta su último día (incluido)", () => {
    // Hasta el lunes 14: 2, 7, 9 y 14 → 4 de 9.
    const charge = monthlyCharge({ ...base, enrollmentEndsOn: "2026-12-14" });
    expect(charge).toMatchObject({ lessonsCharged: 4, gross: 37777 });
  });

  it("aplica solo el descuento mayor", () => {
    const charge = monthlyCharge({ ...base, discountsBp: [1000, 5000] });
    expect(charge).toMatchObject({ discountBp: 5000, discount: 42500, net: 42500 });
  });

  it("prorratea y después descuenta", () => {
    const charge = monthlyCharge({
      ...base,
      enrollmentStartsOn: "2026-12-16",
      discountsBp: [1000],
    });
    expect(charge).toMatchObject({ gross: 47222, discount: 4722, net: 42500 });
  });

  it("si la inscripción no tiene clases en el mes, el cobro es 0", () => {
    expect(monthlyCharge({ ...base, enrollmentStartsOn: "2027-01-04" }).net).toBe(0);
    expect(monthlyCharge({ ...base, lessonDates: [] }).net).toBe(0);
  });
});
