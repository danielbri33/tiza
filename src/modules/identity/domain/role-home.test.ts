import { describe, expect, it } from "vitest";

import { requiresTwoFactor, roleAreas, roleHome } from "./role-home";

describe("roleHome", () => {
  it("lleva al panel del rol de mayor jerarquía", () => {
    expect(roleHome(["teacher", "owner"])).toBe("/dueno");
    expect(roleHome(["guardian", "teacher"])).toBe("/profe");
    expect(roleHome(["student"])).toBe("/familia");
  });

  it("sin roles, al selector de espacio", () => {
    expect(roleHome([])).toBe("/espacios");
  });
});

describe("roleAreas", () => {
  it("no repite el área de familias si es apoderado y alumno a la vez", () => {
    expect(roleAreas(["student", "guardian"])).toEqual([{ path: "/familia", label: "Familia" }]);
  });

  it("lista las áreas en orden de jerarquía", () => {
    expect(roleAreas(["guardian", "teacher"]).map((a) => a.path)).toEqual(["/profe", "/familia"]);
  });

  it("el dueño también ve Administración", () => {
    expect(roleAreas(["owner"]).map((a) => a.path)).toEqual(["/dueno", "/admin"]);
  });
});

describe("requiresTwoFactor", () => {
  it("lo exige a dueño y admin, aunque tengan otros roles", () => {
    expect(requiresTwoFactor(["owner"])).toBe(true);
    expect(requiresTwoFactor(["teacher", "admin"])).toBe(true);
  });

  it("no lo exige a profes ni familias", () => {
    expect(requiresTwoFactor(["teacher", "guardian"])).toBe(false);
    expect(requiresTwoFactor(["student"])).toBe(false);
  });
});
