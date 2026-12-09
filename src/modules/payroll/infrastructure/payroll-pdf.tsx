import { Document, Page, renderToBuffer, StyleSheet, Text, View } from "@react-pdf/renderer";

import {
  monthLabel,
  percentFromBp,
  RULE_LABEL,
  RUN_STATUS_LABEL,
} from "@/components/payroll/labels";
import { formatCLP, formatDateCL, formatDateTimeCL, formatTimeCL } from "@/lib/format";

import type { PayrollDetail } from "../application/queries";

const styles = StyleSheet.create({
  page: { padding: 40, fontSize: 10, fontFamily: "Helvetica", color: "#111" },
  header: { marginBottom: 16 },
  org: { fontSize: 10, color: "#555" },
  title: { fontSize: 16, fontFamily: "Helvetica-Bold", marginTop: 4 },
  meta: { marginTop: 4, color: "#333" },
  draft: { marginTop: 6, color: "#b45309", fontFamily: "Helvetica-Bold" },
  section: { marginTop: 14 },
  h2: { fontSize: 11, fontFamily: "Helvetica-Bold", marginBottom: 6 },
  row: {
    flexDirection: "row",
    borderBottomWidth: 0.5,
    borderBottomColor: "#ddd",
    paddingVertical: 3,
  },
  head: { fontFamily: "Helvetica-Bold", borderBottomColor: "#999" },
  cDate: { width: "24%" },
  cClass: { width: "30%" },
  cRule: { width: "18%" },
  cMin: { width: "8%", textAlign: "right" },
  cAmount: { width: "20%", textAlign: "right" },
  cReason: { width: "80%" },
  totals: { marginTop: 16, marginLeft: "auto", width: "50%" },
  totalRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 2 },
  net: {
    fontFamily: "Helvetica-Bold",
    fontSize: 12,
    borderTopWidth: 1,
    paddingTop: 4,
    marginTop: 2,
  },
  footer: { position: "absolute", bottom: 24, left: 40, right: 40, fontSize: 8, color: "#777" },
});

const clp = (n: number | null) => (n === null ? "—" : formatCLP(n));

/** Documento PDF de una liquidación (honorarios del profe en el mes). */
export function PayrollPdf({
  detail,
  organizationName,
  generatedAt,
}: {
  detail: PayrollDetail;
  organizationName: string;
  generatedAt: Date;
}) {
  const linesTotal = detail.lines.reduce((sum, l) => sum + l.amount, 0);
  const final = detail.status === "approved" || detail.status === "paid";
  return (
    <Document
      title={`Liquidación ${detail.period} · ${detail.teacherName}`}
      author={organizationName}
      language="es-CL"
    >
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          <Text style={styles.org}>{organizationName}</Text>
          <Text style={styles.title}>Liquidación de honorarios · {monthLabel(detail.period)}</Text>
          <Text style={styles.meta}>
            {detail.teacherName}
            {detail.teacherRut ? ` · RUT ${detail.teacherRut}` : ""}
          </Text>
          <Text style={styles.meta}>
            Estado: {RUN_STATUS_LABEL[detail.status]}
            {detail.approvedAt ? ` · aprobada el ${formatDateCL(detail.approvedAt)}` : ""}
            {detail.paidAt ? ` · pagada el ${formatDateCL(detail.paidAt)}` : ""}
          </Text>
          {!final && (
            <Text style={styles.draft}>
              Documento provisorio: la liquidación aún no está aprobada.
            </Text>
          )}
        </View>

        <View style={styles.section}>
          <Text style={styles.h2}>Clases ({detail.lines.length})</Text>
          <View style={[styles.row, styles.head]} fixed>
            <Text style={styles.cDate}>Fecha</Text>
            <Text style={styles.cClass}>Clase</Text>
            <Text style={styles.cRule}>Regla</Text>
            <Text style={styles.cMin}>Min</Text>
            <Text style={styles.cAmount}>Monto</Text>
          </View>
          {detail.lines.map((l) => (
            <View key={l.lessonId} style={styles.row} wrap={false}>
              <Text style={styles.cDate}>
                {formatDateCL(l.startsAt)} {formatTimeCL(l.startsAt)}
              </Text>
              <Text style={styles.cClass}>{l.group ?? l.subject}</Text>
              <Text style={styles.cRule}>{RULE_LABEL[l.rule]}</Text>
              <Text style={styles.cMin}>{l.minutes}</Text>
              <Text style={styles.cAmount}>
                {formatCLP(l.amount)} ({formatCLP(l.hourlyRate)}/h)
              </Text>
            </View>
          ))}
          <View style={styles.row}>
            <Text style={[styles.cReason, { fontFamily: "Helvetica-Bold" }]}>Total clases</Text>
            <Text style={styles.cAmount}>{formatCLP(linesTotal)}</Text>
          </View>
        </View>

        {detail.adjustments.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.h2}>Ajustes</Text>
            {detail.adjustments.map((a) => (
              <View key={a.id} style={styles.row} wrap={false}>
                <Text style={styles.cReason}>{a.reason}</Text>
                <Text style={styles.cAmount}>
                  {a.amount > 0 ? "+" : "-"}
                  {formatCLP(Math.abs(a.amount))}
                </Text>
              </View>
            ))}
          </View>
        )}

        <View style={styles.totals} wrap={false}>
          <View style={styles.totalRow}>
            <Text>Bruto</Text>
            <Text>{clp(detail.gross)}</Text>
          </View>
          <View style={styles.totalRow}>
            <Text>Retención ({percentFromBp(detail.withholdingRateBp)})</Text>
            <Text>-{clp(detail.withholding)}</Text>
          </View>
          <View style={[styles.totalRow, styles.net]}>
            <Text>Líquido a pagar</Text>
            <Text>{clp(detail.net)}</Text>
          </View>
        </View>

        <Text
          style={styles.footer}
          fixed
          render={({ pageNumber, totalPages }) =>
            `Generado por Tiza el ${formatDateTimeCL(generatedAt)} · página ${pageNumber} de ${totalPages}`
          }
        />
      </Page>
    </Document>
  );
}

/** El PDF listo para descargar. */
export function renderPayrollPdf(args: {
  detail: PayrollDetail;
  organizationName: string;
  generatedAt: Date;
}): Promise<Buffer> {
  return renderToBuffer(<PayrollPdf {...args} />);
}
