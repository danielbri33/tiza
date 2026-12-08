import { describe, expect, it } from "vitest";

import { absenceStreak, shouldAlertAbsences } from "./absences";

describe("absenceStreak", () => {
  it("cuenta las faltas sin aviso del final", () => {
    expect(absenceStreak(["absent_no_notice", "absent_no_notice", "present"])).toBe(2);
  });

  it("una presencia corta la racha", () => {
    expect(absenceStreak(["present", "absent_no_notice"])).toBe(0);
  });

  it("una ausencia con aviso también la corta", () => {
    expect(absenceStreak(["absent_no_notice", "absent_notice", "absent_no_notice"])).toBe(1);
  });

  it("las clases sin marcar no cortan ni suman", () => {
    expect(absenceStreak(["absent_no_notice", "pending", "absent_no_notice"])).toBe(2);
  });

  it("sin historial no hay racha", () => {
    expect(absenceStreak([])).toBe(0);
  });
});

describe("shouldAlertAbsences", () => {
  it("avisa justo al llegar al umbral", () => {
    expect(shouldAlertAbsences(["absent_no_notice", "absent_no_notice"], 2)).toBe(true);
  });

  it("no repite el aviso en la tercera falta", () => {
    expect(
      shouldAlertAbsences(["absent_no_notice", "absent_no_notice", "absent_no_notice"], 2),
    ).toBe(false);
  });

  it("no avisa antes del umbral ni con umbral 0", () => {
    expect(shouldAlertAbsences(["absent_no_notice"], 2)).toBe(false);
    expect(shouldAlertAbsences([], 0)).toBe(false);
  });
});
