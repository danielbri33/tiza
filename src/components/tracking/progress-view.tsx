import { es } from "date-fns/locale";
import { format } from "date-fns";

import type { ProgressReport } from "@/modules/tracking/application/progress";
import type { StudentProgress } from "@/modules/tracking/domain/progress";
import { formatGrade } from "@/modules/tracking/domain/grades";

import { ProgressCharts, type ProgressPoint } from "./progress-charts";

const pct = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 1 });

/** "2028-12" → "diciembre 2028" / "dic 28". */
const monthDate = (month: string) => new Date(`${month}-15T12:00:00Z`);
const longMonth = (month: string) => format(monthDate(month), "MMMM yyyy", { locale: es });
const shortMonth = (month: string) => format(monthDate(month), "MMM yy", { locale: es });

const attendanceText = (p: StudentProgress) =>
  p.attendanceBp === null ? "—" : `${pct.format(p.attendanceBp / 100)} %`;
const averageText = (p: StudentProgress) =>
  p.averageTenths === null ? "—" : formatGrade(p.averageTenths);

function Tile({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border p-4">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="text-2xl font-semibold">{value}</span>
      <span className="text-xs text-muted-foreground">{detail}</span>
    </div>
  );
}

/** Progreso de un alumno: el mes actual en cifras, gráficos de 6 meses, tabla y temas. */
export function ProgressView({
  report,
  showName = true,
}: {
  report: ProgressReport;
  showName?: boolean;
}) {
  const current = report.months[report.months.length - 1]!;
  const previous = report.months[report.months.length - 2];
  const points: ProgressPoint[] = report.months.map((m) => ({
    label: shortMonth(m.month),
    attendance: m.attendanceBp === null ? null : m.attendanceBp / 100,
    average: m.averageTenths === null ? null : m.averageTenths / 10,
  }));
  const topicMonths = [current, previous].filter(
    (m): m is StudentProgress => m !== undefined && m.topics.length > 0,
  );

  return (
    <section aria-label={`Progreso de ${report.student.name}`} className="flex flex-col gap-6">
      {showName && <h2 className="text-lg font-semibold">{report.student.name}</h2>}

      <div className="flex flex-col gap-3">
        <h3 className="font-medium first-letter:uppercase">{longMonth(current.month)}</h3>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile
            label="Asistencia"
            value={attendanceText(current)}
            detail={
              current.marked === 0
                ? "Sin clases marcadas"
                : `${current.present} de ${current.marked} clases`
            }
          />
          <Tile
            label="Promedio"
            value={averageText(current)}
            detail={
              current.gradedCount === 0
                ? "Sin notas"
                : `${current.gradedCount} ${current.gradedCount === 1 ? "nota" : "notas"}`
            }
          />
          <Tile
            label="Tareas entregadas"
            value={`${current.submitted}/${current.assigned}`}
            detail="Con entrega este mes"
          />
          <Tile
            label="Temas vistos"
            value={String(current.topics.length)}
            detail="Según las notas de clase"
          />
        </div>
      </div>

      <ProgressCharts points={points} />

      <details className="rounded-lg border p-3 text-sm">
        <summary className="cursor-pointer font-medium">Ver tabla por mes</summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left">
            <caption className="sr-only">
              Asistencia, promedio y tareas de {report.student.name} por mes
            </caption>
            <thead className="text-muted-foreground">
              <tr>
                <th scope="col" className="py-1 pr-4 font-medium">
                  Mes
                </th>
                <th scope="col" className="py-1 pr-4 font-medium">
                  Asistencia
                </th>
                <th scope="col" className="py-1 pr-4 font-medium">
                  Promedio
                </th>
                <th scope="col" className="py-1 font-medium">
                  Tareas
                </th>
              </tr>
            </thead>
            <tbody>
              {report.months.map((m) => (
                <tr key={m.month} className="border-t">
                  <th scope="row" className="py-1 pr-4 font-normal first-letter:uppercase">
                    {longMonth(m.month)}
                  </th>
                  <td className="py-1 pr-4">
                    {attendanceText(m)}
                    {m.marked > 0 && (
                      <span className="text-muted-foreground">
                        {" "}
                        ({m.present}/{m.marked})
                      </span>
                    )}
                  </td>
                  <td className="py-1 pr-4">{averageText(m)}</td>
                  <td className="py-1">
                    {m.submitted}/{m.assigned}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      <div className="flex flex-col gap-3">
        <h3 className="font-medium">Temas vistos</h3>
        {topicMonths.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aún no hay temas registrados.</p>
        ) : (
          topicMonths.map((m) => (
            <div key={m.month} className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground first-letter:uppercase">
                {longMonth(m.month)}
              </span>
              <ul className="flex flex-wrap gap-2">
                {m.topics.map((t) => (
                  <li key={t} className="rounded-full border px-3 py-1">
                    {t}
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
