import { Document, Page, renderToBuffer, StyleSheet, Text, View } from "@react-pdf/renderer";

import { monthLabel } from "@/components/payroll/labels";
import { formatDateCL, formatDateTimeCL } from "@/lib/format";

import { formatGrade } from "../domain/grades";
import {
  attendanceText,
  averageText,
  type MonthlyReportData,
  paymentText,
} from "../application/report-data";

const styles = StyleSheet.create({
  page: { padding: 40, fontSize: 10, fontFamily: "Helvetica", color: "#111" },
  org: { fontSize: 10, color: "#555" },
  title: { fontSize: 16, fontFamily: "Helvetica-Bold", marginTop: 4 },
  meta: { marginTop: 4, color: "#333" },
  tiles: { flexDirection: "row", marginTop: 16, gap: 8 },
  tile: { flex: 1, borderWidth: 0.5, borderColor: "#ccc", borderRadius: 4, padding: 8 },
  tileLabel: { color: "#555", fontSize: 9 },
  tileValue: { fontSize: 14, fontFamily: "Helvetica-Bold", marginTop: 2 },
  tileDetail: { color: "#555", fontSize: 8, marginTop: 2 },
  section: { marginTop: 16 },
  h2: { fontSize: 11, fontFamily: "Helvetica-Bold", marginBottom: 6 },
  row: {
    flexDirection: "row",
    borderBottomWidth: 0.5,
    borderBottomColor: "#ddd",
    paddingVertical: 3,
  },
  head: { fontFamily: "Helvetica-Bold", borderBottomColor: "#999" },
  cTitle: { width: "55%" },
  cDue: { width: "25%" },
  cGrade: { width: "20%", textAlign: "right" },
  feedback: { color: "#444", paddingLeft: 8, paddingBottom: 3 },
  muted: { color: "#555" },
  item: { marginBottom: 4 },
  footer: { position: "absolute", bottom: 24, left: 40, right: 40, fontSize: 8, color: "#777" },
});

const date = (key: string) => formatDateCL(new Date(`${key}T12:00:00Z`));

/** Reporte mensual al apoderado: asistencia, temas, notas, comentarios y estado de pago. */
export function ReportPdf({ data }: { data: MonthlyReportData }) {
  const p = data.progress;
  return (
    <Document title={`Reporte ${data.period} - ${data.studentName}`} author={data.organizationName}>
      <Page size="A4" style={styles.page}>
        <Text style={styles.org}>{data.organizationName}</Text>
        <Text style={styles.title}>Reporte mensual · {monthLabel(data.period)}</Text>
        <Text style={styles.meta}>{data.studentName}</Text>

        <View style={styles.tiles}>
          <View style={styles.tile}>
            <Text style={styles.tileLabel}>Asistencia</Text>
            <Text style={styles.tileValue}>{attendanceText(p)}</Text>
            <Text style={styles.tileDetail}>
              {p.marked === 0 ? "Sin clases marcadas" : `${p.present} de ${p.marked} clases`}
            </Text>
          </View>
          <View style={styles.tile}>
            <Text style={styles.tileLabel}>Promedio</Text>
            <Text style={styles.tileValue}>{averageText(p)}</Text>
            <Text style={styles.tileDetail}>
              {p.gradedCount === 0 ? "Sin notas" : `${p.gradedCount} notas`}
            </Text>
          </View>
          <View style={styles.tile}>
            <Text style={styles.tileLabel}>Tareas entregadas</Text>
            <Text style={styles.tileValue}>
              {p.submitted}/{p.assigned}
            </Text>
            <Text style={styles.tileDetail}>Con entrega en el mes</Text>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.h2}>Temas vistos</Text>
          {p.topics.length === 0 ? (
            <Text style={styles.muted}>No hay temas registrados este mes.</Text>
          ) : (
            <Text>{p.topics.join(" · ")}</Text>
          )}
        </View>

        <View style={styles.section}>
          <Text style={styles.h2}>Notas</Text>
          {data.grades.length === 0 ? (
            <Text style={styles.muted}>No hay tareas calificadas este mes.</Text>
          ) : (
            <>
              <View style={[styles.row, styles.head]}>
                <Text style={styles.cTitle}>Tarea</Text>
                <Text style={styles.cDue}>Entrega</Text>
                <Text style={styles.cGrade}>Nota</Text>
              </View>
              {data.grades.map((g, i) => (
                <View key={i} wrap={false}>
                  <View style={styles.row}>
                    <Text style={styles.cTitle}>{g.title}</Text>
                    <Text style={styles.cDue}>{date(g.dueOn)}</Text>
                    <Text style={styles.cGrade}>{formatGrade(g.scoreTenths)}</Text>
                  </View>
                  {g.feedback && <Text style={styles.feedback}>{g.feedback}</Text>}
                </View>
              ))}
            </>
          )}
        </View>

        <View style={styles.section}>
          <Text style={styles.h2}>Comentarios de los profes</Text>
          {data.comments.length === 0 ? (
            <Text style={styles.muted}>No hay comentarios este mes.</Text>
          ) : (
            data.comments.map((c, i) => (
              <Text key={i} style={styles.item}>
                {date(c.date)} · {c.teacherName}: {c.text}
              </Text>
            ))
          )}
        </View>

        <View style={styles.section}>
          <Text style={styles.h2}>Estado de pago</Text>
          <Text>{paymentText(data.payment)}</Text>
        </View>

        <Text style={styles.footer} fixed>
          Generado el {formatDateTimeCL(data.generatedAt)} por Tiza · Registro del mes: no se
          modifica.
        </Text>
      </Page>
    </Document>
  );
}

export function renderReportPdf(data: MonthlyReportData): Promise<Buffer> {
  return renderToBuffer(<ReportPdf data={data} />);
}
