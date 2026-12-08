import { describe, expect, it } from "vitest";

import { safeRedirect } from "./safe-redirect";

describe("safeRedirect", () => {
  it("acepta rutas internas", () => {
    expect(safeRedirect("/dueno/panel")).toBe("/dueno/panel");
    expect(safeRedirect("/familia?pupilo=1")).toBe("/familia?pupilo=1");
  });

  it("rechaza otros sitios y usa el destino por defecto", () => {
    expect(safeRedirect("https://malo.example.com")).toBe("/inicio");
    expect(safeRedirect("//malo.example.com")).toBe("/inicio");
    expect(safeRedirect("/\\malo.example.com")).toBe("/inicio");
    expect(safeRedirect("javascript:alert(1)")).toBe("/inicio");
  });

  it("si no hay valor, usa el destino por defecto", () => {
    expect(safeRedirect(undefined)).toBe("/inicio");
    expect(safeRedirect(["/a", "/b"], "/espacios")).toBe("/espacios");
  });
});
