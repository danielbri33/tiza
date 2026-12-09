import type { ReportStatus } from "@/modules/tracking/application/monthly-reports";

export const REPORT_STATUS_LABEL: Record<ReportStatus, string> = {
  generated: "Generado, sin enviar",
  sent: "Enviado",
  failed: "Envío fallido",
};
