-- Google Sheets (Fase 8): estado de la conexión para mostrarlo en la app.

-- La demo traía una conexión de ejemplo sin planilla real (estado
-- "demo_disconnected"); la app nunca creó otras. Se borra antes de la regla.
DELETE FROM "sheet_connections" WHERE "status" NOT IN ('syncing', 'active', 'error');
ALTER TABLE "sheet_connections"
  ADD COLUMN "last_synced_at" TIMESTAMPTZ(3),
  ADD COLUMN "last_error" TEXT;

ALTER TABLE "sheet_connections"
  ADD CONSTRAINT "sheet_connections_status_check"
    CHECK ("status" IN ('syncing', 'active', 'error')),
  ADD CONSTRAINT "sheet_connections_spreadsheet_id_check"
    CHECK (char_length("spreadsheet_id") BETWEEN 20 AND 100),
  ADD CONSTRAINT "sheet_connections_last_error_check"
    CHECK ("last_error" IS NULL OR char_length("last_error") <= 500);

-- Cada fila de la planilla pertenece a una sola entidad por pestaña.
ALTER TABLE "sheet_row_links"
  ADD CONSTRAINT "sheet_row_links_row_number_check" CHECK ("row_number" IS NULL OR "row_number" >= 2);
CREATE UNIQUE INDEX "sheet_row_links_connection_tab_row_key"
  ON "sheet_row_links" ("connection_id", "tab", "row_number");
