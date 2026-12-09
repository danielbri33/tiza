import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Html,
  Preview,
  Text,
} from "@react-email/components";
import { render } from "@react-email/render";

import type { Email } from "@/lib/email";
import { formatCLP, formatDateCL } from "@/lib/format";

import type { ReminderKind } from "../application/delinquency";

export type PaymentReminder = {
  kind: ReminderKind;
  organizationName: string;
  recipientName: string;
  studentName: string;
  /** CLP enteros. */
  amount: number;
  /** "YYYY-MM-DD" (hora de Chile). */
  dueOn: string;
  /** Página de pagos de la familia. */
  paymentsUrl: string;
};

const font = "Inter, 'Segoe UI', Helvetica, Arial, sans-serif";
const dueLabel = (iso: string) => formatDateCL(new Date(`${iso}T12:00:00Z`));

export function paymentReminderSubject(r: PaymentReminder): string {
  const amount = formatCLP(r.amount);
  if (r.kind === "overdue_7") return `Pago vencido de ${r.studentName}: ${amount}`;
  if (r.kind === "due_today") return `Hoy vence el pago de ${r.studentName}: ${amount}`;
  return `El pago de ${r.studentName} vence el ${dueLabel(r.dueOn)}`;
}

function message(r: PaymentReminder): string {
  const amount = formatCLP(r.amount);
  const due = dueLabel(r.dueOn);
  if (r.kind === "overdue_7") {
    return `El pago de ${r.studentName} por ${amount} venció el ${due}. Si ya lo hiciste, no consideres este mensaje.`;
  }
  if (r.kind === "due_today") return `Hoy vence el pago de ${r.studentName} por ${amount}.`;
  return `El pago de ${r.studentName} por ${amount} vence el ${due}.`;
}

/** Recordatorio de pago (3 días antes, el día del vencimiento y 7 días después). */
export function PaymentReminderEmail({ reminder: r }: { reminder: PaymentReminder }) {
  return (
    <Html lang="es">
      <Head />
      <Preview>{paymentReminderSubject(r)}</Preview>
      <Body style={{ backgroundColor: "#f6f7f6", fontFamily: font, color: "#111" }}>
        <Container style={{ backgroundColor: "#fff", padding: 24, borderRadius: 8, maxWidth: 520 }}>
          <Text style={{ color: "#555", margin: 0 }}>{r.organizationName}</Text>
          <Heading as="h1" style={{ fontSize: 20, margin: "4px 0 16px" }}>
            {r.kind === "overdue_7" ? "Pago vencido" : "Recordatorio de pago"}
          </Heading>
          <Text>Hola, {r.recipientName}:</Text>
          <Text>{message(r)}</Text>
          <Button
            href={r.paymentsUrl}
            style={{
              backgroundColor: "#0f5c4d",
              color: "#fff",
              padding: "10px 16px",
              borderRadius: 6,
              fontWeight: 600,
            }}
          >
            Ver y pagar
          </Button>
          <Text style={{ fontSize: 13, color: "#555" }}>{r.paymentsUrl}</Text>
        </Container>
      </Body>
    </Html>
  );
}

export async function paymentReminderEmail(to: string, reminder: PaymentReminder): Promise<Email> {
  const element = <PaymentReminderEmail reminder={reminder} />;
  const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
  return { to, subject: paymentReminderSubject(reminder), html, text };
}
