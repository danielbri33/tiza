import { describe, expect, it } from "vitest";

import { isCancelled, TEACHER_COLORS, teacherColor } from "./calendar-colors";

/** Luminancia relativa WCAG de un color #rrggbb. */
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

describe("colores del calendario", () => {
  it.each(TEACHER_COLORS)("%s contrasta ≥ 4,5:1 con blanco", (color) => {
    expect(1.05 / (luminance(color) + 0.05)).toBeGreaterThanOrEqual(4.5);
  });

  it("da la vuelta cuando hay más profes que colores", () => {
    expect(teacherColor(TEACHER_COLORS.length)).toBe(TEACHER_COLORS[0]);
    expect(teacherColor(-1)).toBe(TEACHER_COLORS.at(-1));
  });

  it("reconoce los estados cancelados", () => {
    expect(isCancelled("cancelled_late")).toBe(true);
    expect(isCancelled("scheduled")).toBe(false);
  });
});
