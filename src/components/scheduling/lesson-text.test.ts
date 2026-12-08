import { describe, expect, it } from "vitest";

import { outcomeLines } from "./lesson-text";

describe("outcomeLines", () => {
  it("cancelación del profe", () => {
    expect(
      outcomeLines(
        {
          lessonStatus: "cancelled_by_teacher",
          chargeStudent: false,
          payTeacher: false,
          makeup: { reason: "teacher_cancelled", expiresOn: "2027-01-17" },
        },
        false,
      ),
    ).toEqual([
      "La clase se cancela para todos. No se cobra y no se le paga al profe.",
      "Cada alumno recibe una recuperación que vence el 17 de enero de 2027.",
    ]);
  });

  it("alumno de grupo a tiempo con recuperación", () => {
    const lines = outcomeLines(
      {
        lessonStatus: "cancelled_in_time",
        chargeStudent: false,
        payTeacher: false,
        makeup: { reason: "cancelled_in_time", expiresOn: "2027-03-12" },
      },
      true,
    );
    expect(lines[0]).toContain("sigue para el resto del grupo");
    expect(lines[1]).toBe("Recibe una recuperación que vence el 12 de marzo de 2027.");
  });

  it("individual tarde: se cobra y no hay recuperación", () => {
    expect(
      outcomeLines(
        { lessonStatus: "cancelled_late", chargeStudent: true, payTeacher: true, makeup: null },
        false,
      ),
    ).toEqual([
      "Se cancela con menos del plazo: cuenta como dictada y se cobra.",
      "No genera recuperación.",
    ]);
  });
});
