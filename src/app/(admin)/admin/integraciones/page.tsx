import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { Metadata } from "next";
import { Suspense } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireMember } from "@/lib/current-member";
import { formatDateTimeCL } from "@/lib/format";
import { sheetSettings } from "@/modules/integrations/application/sheets";
import { READ_ONLY_TAB_NAMES, STUDENTS_TAB } from "@/modules/integrations/domain/sheets";

import { ScriptSetup } from "./script-setup";
import { SheetForm } from "./sheet-form";

export const metadata: Metadata = { title: "Integraciones · Tiza" };

const STATUS = {
  syncing: "Copiando los datos…",
  active: "Conectada",
  error: "Con error",
} as const;

async function IntegrationsContent() {
  const { organization, actor } = await requireMember(["owner", "admin"]);
  const settings = await sheetSettings({ organizationId: organization.id, actor });
  const { connection } = settings;

  return (
    <section className="flex max-w-2xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Integraciones</h1>
        <p className="text-muted-foreground">Conecta {organization.name} con tus herramientas.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Google Sheets</CardTitle>
          <CardDescription>
            Tiza mantiene al día las pestañas {READ_ONLY_TAB_NAMES.join(", ")} (solo lectura). La
            pestaña {STUDENTS_TAB} se puede editar desde la planilla.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {!settings.configured && (
            <Alert>
              <AlertTitle>Falta configurar Google en el servidor</AlertTitle>
              <AlertDescription>
                Para conectar una planilla, el servidor necesita una cuenta de servicio de Google
                (variables GOOGLE_SHEETS_SERVICE_ACCOUNT_EMAIL y GOOGLE_SHEETS_PRIVATE_KEY).
              </AlertDescription>
            </Alert>
          )}

          {connection && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Estado</dt>
              <dd className="font-medium">{STATUS[connection.status]}</dd>
              <dt className="text-muted-foreground">Última copia</dt>
              <dd>
                {connection.lastSyncedAt ? formatDateTimeCL(connection.lastSyncedAt) : "Todavía no"}
              </dd>
              <dt className="text-muted-foreground">Planilla</dt>
              <dd>
                <a
                  href={connection.url}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium underline underline-offset-4"
                >
                  Abrir en Google Sheets
                  <span className="sr-only"> (se abre en otra pestaña)</span>
                </a>
              </dd>
            </dl>
          )}
          {connection?.status === "error" && connection.lastError && (
            <Alert variant="destructive">
              <AlertTitle>No se pudo escribir en la planilla</AlertTitle>
              <AlertDescription>{connection.lastError}</AlertDescription>
            </Alert>
          )}

          {settings.configured && settings.canEdit && (
            <>
              <ol className="list-decimal space-y-1 pl-5 text-sm">
                <li>
                  Crea una planilla en Google Sheets. Si usas una que ya tienes, renombra las
                  pestañas que se llamen igual que las de Tiza.
                </li>
                <li>
                  Compártela como <strong>Editor</strong> con{" "}
                  <span className="break-all font-medium">{settings.serviceAccountEmail}</span>.
                </li>
                <li>Pega aquí el enlace de la planilla.</li>
              </ol>
              <SheetForm current={connection?.url ?? null} />
            </>
          )}
          {settings.configured && !settings.canEdit && !connection && (
            <p className="text-sm text-muted-foreground">
              Todavía no hay planilla conectada. La conecta la dueña o el dueño del espacio.
            </p>
          )}
        </CardContent>
      </Card>

      {connection && settings.canEdit && (
        <Card>
          <CardHeader>
            <CardTitle>Editar alumnos desde la planilla</CardTitle>
            <CardDescription>
              Con un script de Google, lo que escribas en la pestaña {STUDENTS_TAB} se guarda en
              Tiza, y la columna Estado te dice si quedó bien.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ScriptSetup
              hasKey={connection.hasScriptKey}
              script={await readFile(join(process.cwd(), "apps-script", "Code.gs"), "utf8")}
            />
          </CardContent>
        </Card>
      )}
    </section>
  );
}

/** Cada página lee la sesión dentro de su propio Suspense (navegación instantánea). */
export default function IntegrationsPage() {
  return (
    <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
      <IntegrationsContent />
    </Suspense>
  );
}
