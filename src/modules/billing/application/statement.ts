import type { PaymentMethod, PaymentStatus } from "@/generated/prisma/client";
import { localDateKey } from "@/lib/format";
import { can } from "@/modules/identity/domain/permissions";

import type { Aging } from "../domain/aging";
import { type BillingMember, type BillingOptions, runAs } from "./common";
import { agingByStudent, debtBlock } from "./delinquency";
import { studentBalance } from "./ledger";
import { MERCADOPAGO } from "./payment-settings";

/** Movimientos recientes que se muestran por alumno. */
const RECENT = 12;

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

export type FamilyChargeRow = {
  id: string;
  description: string;
  amount: number;
  /** Fecha de vencimiento "YYYY-MM-DD". */
  dueOn: string;
};

export type FamilyPaymentRow = {
  id: string;
  amount: number;
  method: PaymentMethod;
  status: PaymentStatus;
  createdAt: Date;
  /** Transferencia: día informado ("YYYY-MM-DD"). */
  transferredOn: string | null;
  /** Transferencia rechazada: el motivo. */
  reviewNote: string | null;
};

export type FamilyAccount = {
  studentId: string;
  name: string;
  /** Positivo = debe; negativo = saldo a favor. */
  balance: number;
  /** El apoderado (o el alumno adulto) puede pagar en línea. */
  canPay: boolean;
  /** Al día, por vencer o vencido (SPEC, morosidad). */
  aging: Aging;
  /** La deuda vencida le impide reservar (si la academia activó el bloqueo). */
  bookingBlocked: boolean;
  charges: FamilyChargeRow[];
  payments: FamilyPaymentRow[];
};

export type FamilyBilling = {
  /** La academia ya configuró Mercado Pago. */
  onlinePayments: boolean;
  accounts: FamilyAccount[];
};

/**
 * Estado de cuenta de la familia: saldo y últimos cargos y pagos de cada
 * pupilo (o del propio alumno adulto). Un alumno menor no ve cobros.
 */
export async function familyBilling(
  member: BillingMember,
  { client, now = new Date() }: BillingOptions = {},
): Promise<FamilyBilling> {
  const { actor } = member;
  const ids = [...new Set([...(actor.guardianStudentIds ?? []), actor.studentId ?? ""])].filter(
    (id) => id !== "" && can(actor, "billing.view", { studentId: id }),
  );

  return runAs(
    member,
    async (tx) => {
      const credential = await tx.paymentCredential.findUnique({
        where: {
          organizationId_provider: { organizationId: member.organizationId, provider: MERCADOPAGO },
        },
        select: { organizationId: true },
      });
      const students = await tx.student.findMany({
        where: { id: { in: ids } },
        select: { id: true, user: { select: { name: true } } },
      });

      const accounts: FamilyAccount[] = [];
      for (const s of students) {
        // Una transacción atiende una consulta a la vez: van en serie.
        const balance = await studentBalance(tx, s.id);
        const [aging] = await agingByStudent(tx, localDateKey(now), [s.id]);
        const block = await debtBlock(tx, member.organizationId, s.id, now);
        const charges = await tx.charge.findMany({
          where: { studentId: s.id },
          orderBy: [{ dueOn: "desc" }, { createdAt: "desc" }],
          take: RECENT,
        });
        const payments = await tx.payment.findMany({
          where: { studentId: s.id },
          orderBy: { createdAt: "desc" },
          take: RECENT,
        });
        accounts.push({
          studentId: s.id,
          name: s.user.name,
          balance,
          canPay: can(actor, "billing.pay", { studentId: s.id }),
          aging: aging!.aging,
          bookingBlocked: block.blocked,
          charges: charges.map((c) => ({
            id: c.id,
            description: c.description,
            amount: c.amount,
            dueOn: isoDate(c.dueOn),
          })),
          payments: payments.map((p) => ({
            id: p.id,
            amount: p.amount,
            method: p.method,
            status: p.status,
            createdAt: p.createdAt,
            transferredOn: p.transferredOn ? isoDate(p.transferredOn) : null,
            reviewNote: p.reviewNote,
          })),
        });
      }
      accounts.sort((a, b) => a.name.localeCompare(b.name, "es"));
      return { onlinePayments: !!credential, accounts };
    },
    client,
  );
}
