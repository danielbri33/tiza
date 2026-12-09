import { describe, expect, it } from "vitest";

import { badgeLabel, bellLabel, isInternalLink } from "./notifications";

describe("badgeLabel", () => {
  it("nada sin no leídas; el número hasta 9; después 9+", () => {
    expect(badgeLabel(0)).toBeNull();
    expect(badgeLabel(-1)).toBeNull();
    expect(badgeLabel(1)).toBe("1");
    expect(badgeLabel(9)).toBe("9");
    expect(badgeLabel(10)).toBe("9+");
  });
});

describe("bellLabel", () => {
  it("dice cuántas hay sin leer, en singular o plural", () => {
    expect(bellLabel(0)).toBe("Notificaciones");
    expect(bellLabel(1)).toBe("Notificaciones, 1 sin leer");
    expect(bellLabel(12)).toBe("Notificaciones, 12 sin leer");
  });
});

describe("isInternalLink", () => {
  it("acepta rutas de la app", () => {
    expect(isInternalLink("/profe/clases/123")).toBe(true);
    expect(isInternalLink("/admin/morosidad?filtro=vencido")).toBe(true);
  });

  it("rechaza otros sitios, rutas raras y textos largos", () => {
    expect(isInternalLink("https://otro.cl")).toBe(false);
    expect(isInternalLink("//otro.cl/x")).toBe(false);
    expect(isInternalLink("/\\otro.cl")).toBe(false);
    expect(isInternalLink("profe/clases")).toBe(false);
    expect(isInternalLink("/")).toBe(false);
    expect(isInternalLink(`/${"a".repeat(300)}`)).toBe(false);
  });
});
