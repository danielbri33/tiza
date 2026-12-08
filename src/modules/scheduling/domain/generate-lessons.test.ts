import { describe, expect, it } from "vitest";

import { type GroupSchedule, generateLessons } from "./generate-lessons";

/** "PAES M1 · Grupo A" del seed: lunes y miércoles a las 17:00, 90 min. */
const grupoA: GroupSchedule = {
  weeklySlots: [
    { weekday: 0, startLocal: "17:00" },
    { weekday: 2, startLocal: "17:00" },
  ],
  durationMinutes: 90,
  validFrom: "2026-03-02",
  validUntil: null,
};

const starts = (lessons: ReturnType<typeof generateLessons>) =>
  lessons.map((l) => l.startsAt.toISOString());

describe("generateLessons", () => {
  it("genera cada lunes y miércoles del mes, en orden", () => {
    const lessons = generateLessons(grupoA, { year: 2026, month: 12 }, []);
    // Diciembre es verano en Chile (UTC-3): 17:00 local = 20:00 UTC.
    expect(starts(lessons)).toEqual([
      "2026-12-02T20:00:00.000Z", // mié 2
      "2026-12-07T20:00:00.000Z", // lun 7
      "2026-12-09T20:00:00.000Z", // mié 9
      "2026-12-14T20:00:00.000Z",
      "2026-12-16T20:00:00.000Z",
      "2026-12-21T20:00:00.000Z",
      "2026-12-23T20:00:00.000Z",
      "2026-12-28T20:00:00.000Z",
      "2026-12-30T20:00:00.000Z",
    ]);
  });

  it("cada clase dura lo que dice el grupo", () => {
    const [first] = generateLessons(grupoA, { year: 2026, month: 12 }, []);
    expect(first?.endsAt.toISOString()).toBe("2026-12-02T21:30:00.000Z");
  });

  it("en invierno usa UTC-4", () => {
    const lessons = generateLessons(grupoA, { year: 2026, month: 6 }, []);
    // Lunes 1 de junio, 17:00 en Chile = 21:00 UTC.
    expect(starts(lessons)[0]).toBe("2026-06-01T21:00:00.000Z");
  });

  it("respeta el cambio de hora de abril (el domingo 5 se pasa a UTC-4)", () => {
    const lessons = starts(generateLessons(grupoA, { year: 2026, month: 4 }, []));
    expect(lessons[0]).toBe("2026-04-01T20:00:00.000Z"); // mié 1, aún UTC-3
    expect(lessons[1]).toBe("2026-04-06T21:00:00.000Z"); // lun 6, ya UTC-4
  });

  it("respeta el cambio de hora de septiembre (el domingo 6 se pasa a UTC-3)", () => {
    const lessons = starts(generateLessons(grupoA, { year: 2026, month: 9 }, []));
    expect(lessons[0]).toBe("2026-09-02T21:00:00.000Z"); // mié 2, aún UTC-4
    expect(lessons[1]).toBe("2026-09-07T20:00:00.000Z"); // lun 7, ya UTC-3
  });

  it("salta los feriados", () => {
    const lessons = starts(generateLessons(grupoA, { year: 2026, month: 12 }, ["2026-12-14"]));
    expect(lessons).not.toContain("2026-12-14T20:00:00.000Z");
    expect(lessons).toHaveLength(8);
  });

  it("un feriado en otro día de la semana no afecta", () => {
    // Martes 8 de diciembre (Inmaculada Concepción): el grupo no tiene clase ese día.
    expect(generateLessons(grupoA, { year: 2026, month: 12 }, ["2026-12-08"])).toHaveLength(9);
  });

  it("respeta validUntil (incluido)", () => {
    const lessons = starts(
      generateLessons({ ...grupoA, validUntil: "2026-12-16" }, { year: 2026, month: 12 }, []),
    );
    expect(lessons.at(-1)).toBe("2026-12-16T20:00:00.000Z");
    expect(lessons).toHaveLength(5);
  });

  it("respeta validFrom (incluido) cuando el grupo parte a mitad de mes", () => {
    const lessons = starts(
      generateLessons({ ...grupoA, validFrom: "2026-12-09" }, { year: 2026, month: 12 }, []),
    );
    expect(lessons[0]).toBe("2026-12-09T20:00:00.000Z");
    expect(lessons).toHaveLength(7);
  });

  it("un mes fuera de la vigencia del grupo no tiene clases", () => {
    expect(generateLessons(grupoA, { year: 2026, month: 2 }, [])).toEqual([]);
    expect(
      generateLessons({ ...grupoA, validUntil: "2026-11-30" }, { year: 2026, month: 12 }, []),
    ).toEqual([]);
  });

  it("usa la fecha de Chile: una clase a las 22:00 sigue siendo del mismo día", () => {
    // Miércoles 30 de diciembre a las 22:00 en Chile = jueves 31 a la 01:00 UTC.
    const lessons = generateLessons(
      { ...grupoA, weeklySlots: [{ weekday: 2, startLocal: "22:00" }] },
      { year: 2026, month: 12 },
      ["2026-12-31"], // feriado el jueves: no debe borrar la clase del miércoles
    );
    expect(starts(lessons).at(-1)).toBe("2026-12-31T01:00:00.000Z");
  });

  it("entiende sábado (5) y domingo (6)", () => {
    const lessons = generateLessons(
      {
        ...grupoA,
        weeklySlots: [
          { weekday: 6, startLocal: "10:00" },
          { weekday: 5, startLocal: "09:30" },
        ],
      },
      { year: 2026, month: 12 },
      [],
    );
    expect(starts(lessons).slice(0, 2)).toEqual([
      "2026-12-05T12:30:00.000Z", // sáb 5, 09:30
      "2026-12-06T13:00:00.000Z", // dom 6, 10:00
    ]);
  });

  it("un mes de 31 días incluye el último día", () => {
    const lessons = generateLessons(
      { ...grupoA, weeklySlots: [{ weekday: 3, startLocal: "17:00" }] }, // jueves
      { year: 2026, month: 12 },
      [],
    );
    expect(starts(lessons).at(-1)).toBe("2026-12-31T20:00:00.000Z");
  });
});
