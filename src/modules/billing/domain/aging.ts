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
  // TODO(tú): implementar. Lo que debe hacer:
  //  1. Sumar todo lo pagado: ese es el "pozo" para ir cubriendo cargos.
  //  2. Ordenar una COPIA de los cargos por dueOn (más antiguo primero).
  //     Ojo: sort() modifica el arreglo original; usa [...charges] o toSorted.
  //  3. Recorrer los cargos: cada uno se come lo que pueda del pozo; lo que no
  //     alcanza a cubrir queda impago (puede quedar un cargo pagado a medias).
  //  4. Sin nada impago → paid_up.
  //  5. Si algún impago tiene dueOn < today → overdue. Las fechas "YYYY-MM-DD"
  //     se comparan bien como texto. Para los días de atraso, pista:
  //     differenceInCalendarDays de date-fns con parseISO.
  //  6. Si no → upcoming, con el total impago y el dueOn más cercano.
  void charges;
  void payments;
  void today;
  throw new Error("agingStatus: pendiente de implementar");
}
