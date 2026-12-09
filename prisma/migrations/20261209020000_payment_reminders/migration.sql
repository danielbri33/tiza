-- Recordatorios de pago ya avisados. La tarea diaria inserta uno por alumno,
-- tipo y vencimiento: el UNIQUE hace que un reintento no avise dos veces.
CREATE TABLE "payment_reminders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "due_on" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "payment_reminders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payment_reminders_kind_check" CHECK ("kind" IN ('before_due', 'due_today', 'overdue_7'))
);

CREATE UNIQUE INDEX "payment_reminders_student_id_kind_due_on_key" ON "payment_reminders"("student_id", "kind", "due_on");

ALTER TABLE "payment_reminders" ADD CONSTRAINT "payment_reminders_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payment_reminders" ADD CONSTRAINT "payment_reminders_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "payment_reminders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment_reminders" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "payment_reminders"
  USING (organization_id = app_current_org())
  WITH CHECK (organization_id = app_current_org());
