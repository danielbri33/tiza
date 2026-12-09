import { differenceInCalendarDays, parseISO } from "date-fns";

/** Un cargo con vencimiento. `dueOn` es "YYYY-MM-DD" en hora de Chile. */
export type AgingCharge = { amount: number; dueOn: string };

/** Lo que ya abonó el alumno (pagos, notas de crédito…). */
export type AgingPayment = { amount: number };

export type Aging =
  /** Nada pendiente (saldo ≤ 0). */
  | { status: "paid_up" }
  /** Debe, pero nada vencido todavía. */
  | { status: "upcoming"; pendingAmount: number; nextDueOn: string }
  /** Tiene cargos vencidos sin pagar. */
  | { status: "overdue"; overdueAmount: number; daysOverdue: number };

/**
 * Estado de morosidad de un alumno (sección 5 de la SPEC): al día, por vencer
 * o vencido, con los días de atraso.
 *
 * - Los pagos se aplican a los cargos más antiguos primero (por `dueOn`),
 *   aunque vengan desordenados.
 * - Un cargo vence al terminar su `dueOn`: el mismo día todavía está "por vencer";
 *   el día siguiente ya está vencido con 1 día de atraso.
 * - `daysOverdue` se cuenta desde el cargo impago más antiguo.
 * - `overdueAmount` suma solo lo impago de los cargos vencidos.
 *
 * @param today "YYYY-MM-DD" en hora de Chile
 */
export function agingStatus(
  charges: readonly AgingCharge[],
  payments: readonly AgingPayment[],
  today: string,
): Aging {
  // 1. Todo lo abonado es un "pozo" que va cubriendo cargos.
  let pool = payments.reduce((sum, p) => sum + p.amount, 0);

  // 2 y 3. Del más antiguo al más nuevo (sobre una copia: no se toca el original),
  // cada cargo se come lo que pueda del pozo; lo que no alcanza queda impago.
  const unpaid: AgingCharge[] = [];
  for (const charge of [...charges].sort((x, y) => x.dueOn.localeCompare(y.dueOn))) {
    const covered = Math.min(pool, charge.amount);
    pool -= covered;
    if (charge.amount > covered)
      unpaid.push({ amount: charge.amount - covered, dueOn: charge.dueOn });
  }

  // 4. Nada impago: al día.
  if (unpaid.length === 0) return { status: "paid_up" };

  // 5. Vence al terminar su día: con dueOn < today ya está vencido.
  //    "YYYY-MM-DD" se compara bien como texto.
  const overdue = unpaid.filter((c) => c.dueOn < today);
  if (overdue.length > 0) {
    return {
      status: "overdue",
      overdueAmount: overdue.reduce((sum, c) => sum + c.amount, 0),
      // Desde el impago más antiguo (el primero, porque están ordenados).
      daysOverdue: differenceInCalendarDays(parseISO(today), parseISO(overdue[0]!.dueOn)),
    };
  }

  // 6. Debe, pero nada vencido todavía.
  return {
    status: "upcoming",
    pendingAmount: unpaid.reduce((sum, c) => sum + c.amount, 0),
    nextDueOn: unpaid[0]!.dueOn,
  };
}
