import { FileDown } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { requireMember } from "@/lib/current-member";
import { localDateKey } from "@/lib/format";
import { previousPeriod } from "@/modules/payroll/application/prepare";

import { ImportForm } from "./import-form";

export const metadata: Metadata = { title: "Excel · Tiza" };

const monthLabel = (period: string) =>
  new Intl.DateTimeFormat("es-CL", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${period}-01T12:00:00Z`),
  );

const linkClass =
  "inline-flex h-10 w-fit items-center gap-2 rounded-md border px-3 text-sm font-medium hover:bg-muted";

async function ExcelContent() {
  await requireMember(["owner", "admin"]);
  await connection();
  const months = [localDateKey(new Date()).slice(0, 7)];
  while (months.length < 13) months.push(previousPeriod(months.at(-1)!));

  return (
    <section className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Excel</h1>
        <p className="text-muted-foreground">Importa tus alumnos y descarga tus datos.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Importar alumnos</CardTitle>
          <CardDescription>
            Primero ves qué pasará con cada fila. Si alguna tiene un error, no se importa ninguna.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="flex flex-col gap-3 text-sm">
            <p>
              Para agregar alumnos, usa la plantilla. Para cambiar los que ya tienes, descarga la
              lista, edítala y súbela: la columna ID dice quién es quién. Hasta 500 alumnos por
              archivo.
            </p>
            <div className="flex flex-wrap gap-2">
              <a href="/api/exportar/plantilla" download className={linkClass}>
                <FileDown className="size-4" aria-hidden />
                Descargar plantilla
              </a>
              <a href="/api/exportar/alumnos" download className={linkClass}>
                <FileDown className="size-4" aria-hidden />
                Descargar alumnos
              </a>
            </div>
          </div>
          <ImportForm />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Exportar un mes</CardTitle>
          <CardDescription>
            Un archivo con cuatro hojas: Clases, Asistencia, Pagos y Liquidaciones.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action="/api/exportar/mes" method="get" className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="export-month">Mes</Label>
              <select
                id="export-month"
                name="mes"
                className="h-10 rounded-md border bg-background px-3 text-sm"
              >
                {months.map((m) => (
                  <option key={m} value={m}>
                    {monthLabel(m)}
                  </option>
                ))}
              </select>
            </div>
            <Button type="submit" variant="outline" className="h-10">
              Descargar mes
            </Button>
          </form>
        </CardContent>
      </Card>
    </section>
  );
}

/** Cada página lee la sesión dentro de su propio Suspense (navegación instantánea). */
export default function ExcelPage() {
  return (
    <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
      <ExcelContent />
    </Suspense>
  );
}
