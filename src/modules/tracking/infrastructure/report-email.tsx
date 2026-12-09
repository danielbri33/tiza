import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Html,
  Preview,
  Section,
  Text,
} from "@react-email/components";
import { render } from "@react-email/render";

import { monthLabel } from "@/components/payroll/labels";
import type { Email } from "@/lib/email";

import {
  attendanceText,
  averageText,
  type MonthlyReportData,
  paymentText,
} from "../application/report-data";

type Props = { data: MonthlyReportData; guardianName: string; url: string };

const font = "Inter, 'Segoe UI', Helvetica, Arial, sans-serif";

/** Correo del reporte mensual: resumen y enlace para descargar el PDF en Tiza. */
export function MonthlyReportEmail({ data, guardianName, url }: Props) {
  const month = monthLabel(data.period);
  const p = data.progress;
  return (
    <Html lang="es">
      <Head />
      <Preview>
        Reporte de {month} de {data.studentName}
      </Preview>
      <Body style={{ backgroundColor: "#f6f7f6", fontFamily: font, color: "#111" }}>
        <Container style={{ backgroundColor: "#fff", padding: 24, borderRadius: 8, maxWidth: 520 }}>
          <Text style={{ color: "#555", margin: 0 }}>{data.organizationName}</Text>
          <Heading as="h1" style={{ fontSize: 20, margin: "4px 0 16px" }}>
            Reporte de {month}: {data.studentName}
          </Heading>
          <Text>Hola, {guardianName}:</Text>
          <Text>Este es el resumen del mes:</Text>
          <Section>
            <Text style={{ margin: "2px 0" }}>
              Asistencia: <strong>{attendanceText(p)}</strong>
              {p.marked > 0 && ` (${p.present} de ${p.marked} clases)`}
            </Text>
            <Text style={{ margin: "2px 0" }}>
              Promedio: <strong>{averageText(p)}</strong>
            </Text>
            <Text style={{ margin: "2px 0" }}>
              Tareas entregadas:{" "}
              <strong>
                {p.submitted}/{p.assigned}
              </strong>
            </Text>
            <Text style={{ margin: "2px 0" }}>
              Estado de pago: <strong>{paymentText(data.payment)}</strong>
            </Text>
          </Section>
          <Text>
            El reporte completo, con temas, notas y comentarios de los profes, está en Tiza:
          </Text>
          <Button
            href={url}
            style={{
              backgroundColor: "#0f5c4d",
              color: "#fff",
              padding: "10px 16px",
              borderRadius: 6,
              fontWeight: 600,
            }}
          >
            Ver y descargar el reporte
          </Button>
        </Container>
      </Body>
    </Html>
  );
}

/** Arma el correo (HTML y texto plano) para un apoderado. */
export async function monthlyReportEmail(props: Props & { to: string }): Promise<Email> {
  const element = <MonthlyReportEmail {...props} />;
  const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
  return {
    to: props.to,
    subject: `Reporte de ${monthLabel(props.data.period)}: ${props.data.studentName}`,
    html,
    text,
  };
}
