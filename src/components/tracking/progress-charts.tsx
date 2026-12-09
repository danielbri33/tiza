"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export type ProgressPoint = {
  /** "dic 28" */
  label: string;
  /** 0–100 con un decimal, o null si no hubo clases marcadas. */
  attendance: number | null;
  /** 1,0–7,0, o null si no hubo notas. */
  average: number | null;
};

const decimal = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 1 });
const grade = new Intl.NumberFormat("es-CL", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const axis = { fontSize: 12, fill: "var(--muted-foreground)" };

/** Tooltip con el valor primero (en texto, nunca con el color de la serie). */
function ChartTooltip({
  active,
  payload,
  label,
  format,
  empty,
}: {
  active?: boolean;
  payload?: readonly { value?: unknown }[];
  label?: unknown;
  format: (v: number) => string;
  empty: string;
}) {
  if (!active || !payload?.length) return null;
  const value = payload[0]?.value;
  return (
    <div className="rounded-md border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-sm">
      <p className="font-semibold">{typeof value === "number" ? format(value) : empty}</p>
      <p className="text-muted-foreground">{String(label ?? "")}</p>
    </div>
  );
}

/** Asistencia (columnas, 0–100 %) y promedio (línea, 1,0–7,0): dos gráficos, un eje cada uno. */
export function ProgressCharts({ points }: { points: ProgressPoint[] }) {
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <figure className="flex flex-col gap-2">
        <figcaption className="text-sm font-medium">Asistencia por mes</figcaption>
        <div className="h-52" aria-hidden>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axis} />
              <YAxis
                domain={[0, 100]}
                ticks={[0, 25, 50, 75, 100]}
                tickFormatter={(v: number) => `${v} %`}
                tickLine={false}
                axisLine={false}
                tick={axis}
              />
              <Tooltip
                cursor={{ fill: "var(--muted)", opacity: 0.6 }}
                content={(props) => (
                  <ChartTooltip
                    {...props}
                    format={(v) => `${decimal.format(v)} %`}
                    empty="Sin clases marcadas"
                  />
                )}
              />
              <Bar
                dataKey="attendance"
                fill="var(--primary)"
                maxBarSize={24}
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </figure>

      <figure className="flex flex-col gap-2">
        <figcaption className="text-sm font-medium">Promedio de notas por mes</figcaption>
        <div className="h-52" aria-hidden>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: -20 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tick={axis}
                padding={{ left: 16, right: 16 }}
              />
              <YAxis
                domain={[1, 7]}
                ticks={[1, 2, 3, 4, 5, 6, 7]}
                tickFormatter={(v: number) => grade.format(v)}
                tickLine={false}
                axisLine={false}
                tick={axis}
              />
              <Tooltip
                cursor={{ stroke: "var(--muted-foreground)", strokeWidth: 1 }}
                content={(props) => (
                  <ChartTooltip {...props} format={(v) => grade.format(v)} empty="Sin notas" />
                )}
              />
              <Line
                dataKey="average"
                stroke="var(--primary)"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                dot={{ r: 4, fill: "var(--primary)", stroke: "var(--background)", strokeWidth: 2 }}
                activeDot={{
                  r: 5,
                  fill: "var(--primary)",
                  stroke: "var(--background)",
                  strokeWidth: 2,
                }}
                connectNulls={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </figure>
    </div>
  );
}
