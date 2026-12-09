-- Tareas: de un grupo o de un alumno (exactamente uno).
ALTER TABLE "assignments"
  ADD CONSTRAINT assignments_one_target CHECK (num_nonnulls(group_id, student_id) = 1);

-- Entregas coherentes con su estado:
-- calificada ⇔ tiene nota; entregada ⇒ tiene fecha de entrega.
ALTER TABLE "submissions"
  ADD CONSTRAINT submissions_graded_has_score CHECK ((status = 'graded') = (score_tenths IS NOT NULL)),
  ADD CONSTRAINT submissions_submitted_has_time CHECK (status <> 'submitted' OR submitted_at IS NOT NULL);

CREATE INDEX "assignments_group_id_idx" ON "assignments"("group_id");
CREATE INDEX "assignments_student_id_idx" ON "assignments"("student_id");
CREATE INDEX "assignments_teacher_id_idx" ON "assignments"("teacher_id");
CREATE INDEX "submissions_student_id_idx" ON "submissions"("student_id");
