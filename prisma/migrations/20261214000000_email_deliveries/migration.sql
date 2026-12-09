-- Registro de correos enviados (Fase 7). Una fila por espacio + dedupe_key:
-- el UNIQUE hace que una tarea que corre dos veces no mande el mismo correo.
-- status: sending (en curso) · sent · failed (se reintenta).
CREATE TABLE "email_deliveries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "to_email" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'sending',
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "last_error" TEXT,
    "last_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "email_deliveries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "email_deliveries_status_check" CHECK ("status" IN ('sending', 'sent', 'failed')),
    CONSTRAINT "email_deliveries_sent_has_time" CHECK (("status" = 'sent') = ("sent_at" IS NOT NULL)),
    CONSTRAINT "email_deliveries_attempts_check" CHECK ("attempts" >= 1),
    CONSTRAINT "email_deliveries_dedupe_key_check" CHECK (char_length("dedupe_key") BETWEEN 1 AND 200)
);

CREATE UNIQUE INDEX "email_deliveries_organization_id_dedupe_key_key"
  ON "email_deliveries"("organization_id", "dedupe_key");
CREATE INDEX "email_deliveries_status_idx" ON "email_deliveries"("status");

ALTER TABLE "email_deliveries" ADD CONSTRAINT "email_deliveries_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "email_deliveries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "email_deliveries" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "email_deliveries"
  USING (organization_id = app_current_org())
  WITH CHECK (organization_id = app_current_org());
