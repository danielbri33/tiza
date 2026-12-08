import { describe, expect, it } from "vitest";

import { agingStatus } from "./aging";

const nov = { amount: 85000, dueOn: "2026-11-05" };
const dic = { amount: 85000, dueOn: "2026-12-05" };

describe("agingStatus · al día", () => {
  it("sin cargos está al día", () => {
    expect(agingStatus([], [], "2026-12-10")).toEqual({ status: "paid_up" });
  });

  it("con todo pagado está al día", () => {
    expect(agingStatus([nov, dic], [{ amount: 170000 }], "2026-12-10")).toEqual({
      status: "paid_up",
    });
  });

  it("con saldo a favor también está al día", () => {
    expect(agingStatus([nov], [{ amount: 100000 }], "2026-12-10")).toEqual({ status: "paid_up" });
  });

  it("suma varios pagos", () => {
    expect(agingStatus([nov], [{ amount: 50000 }, { amount: 35000 }], "2026-12-10")).toEqual({
      status: "paid_up",
    });
  });
});

describe("agingStatus · por vencer", () => {
  it("un cargo que vence más adelante", () => {
    expect(agingStatus([dic], [], "2026-12-01")).toEqual({
      status: "upcoming",
      pendingAmount: 85000,
      nextDueOn: "2026-12-05",
    });
  });

  it("el mismo día del vencimiento todavía está por vencer", () => {
    expect(agingStatus([dic], [], "2026-12-05").status).toBe("upcoming");
  });

  it("los pagos cubren primero el cargo más antiguo", () => {
    // Pagó noviembre; diciembre aún no vence.
    expect(agingStatus([dic, nov], [{ amount: 85000 }], "2026-12-03")).toEqual({
      status: "upcoming",
      pendingAmount: 85000,
      nextDueOn: "2026-12-05",
    });
  });
});

describe("agingStatus · vencido", () => {
  it("al día siguiente del vencimiento tiene 1 día de atraso", () => {
    expect(agingStatus([dic], [], "2026-12-06")).toEqual({
      status: "overdue",
      overdueAmount: 85000,
      daysOverdue: 1,
    });
  });

  it("un pago parcial deja vencida solo la diferencia", () => {
    expect(agingStatus([nov], [{ amount: 50000 }], "2026-11-10")).toEqual({
      status: "overdue",
      overdueAmount: 35000,
      daysOverdue: 5,
    });
  });

  it("los días se cuentan desde el cargo impago más antiguo", () => {
    expect(agingStatus([dic, nov], [], "2026-12-10")).toEqual({
      status: "overdue",
      overdueAmount: 170000,
      daysOverdue: 35,
    });
  });

  it("si el más antiguo está pagado, cuenta desde el siguiente", () => {
    expect(agingStatus([nov, dic], [{ amount: 85000 }], "2026-12-10")).toEqual({
      status: "overdue",
      overdueAmount: 85000,
      daysOverdue: 5,
    });
  });

  it("solo suma como vencido lo que ya venció", () => {
    // Noviembre a medio pagar y vencido; diciembre aún no vence.
    expect(agingStatus([nov, dic], [{ amount: 60000 }], "2026-12-01")).toEqual({
      status: "overdue",
      overdueAmount: 25000,
      daysOverdue: 26,
    });
  });

  it("cuenta bien los días al cruzar el año", () => {
    const fin = { amount: 40000, dueOn: "2026-12-30" };
    expect(agingStatus([fin], [], "2027-01-02")).toMatchObject({ daysOverdue: 3 });
  });

  it("no modifica el arreglo de cargos que recibe", () => {
    const charges = [dic, nov];
    agingStatus(charges, [], "2026-12-10");
    expect(charges).toEqual([dic, nov]);
  });
});
