import { describe, expect, it } from "vitest";

import { requiresTwoFactor, roleHome } from "./role-home";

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
