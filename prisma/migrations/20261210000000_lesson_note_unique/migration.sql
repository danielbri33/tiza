-- Una nota por clase: el profe la edita en vez de crear otra.
DROP INDEX IF EXISTS "lesson_notes_lesson_id_idx";
CREATE UNIQUE INDEX "lesson_notes_lesson_id_key" ON "lesson_notes"("lesson_id");

-- Última edición de la nota.
ALTER TABLE "lesson_notes" ADD COLUMN "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
