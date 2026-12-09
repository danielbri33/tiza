-- Materiales: el archivo pasa a ser una fila de `files` (con su nombre, tipo y
-- tamaño) y el autor pasa a ser un usuario, para que la dueña también publique.

ALTER TABLE "materials"
  ADD COLUMN "file_id" UUID,
  ADD COLUMN "created_by" UUID;

-- Autor: el usuario del profe que lo subió.
UPDATE "materials" m
   SET "created_by" = t."user_id"
  FROM "teachers" t
 WHERE t."id" = m."uploaded_by_teacher_id";

-- Archivos ya cargados (datos de demo): se registran en `files`. El tamaño real
-- lo completa `pnpm storage:init` al subir el PDF de ejemplo.
INSERT INTO "files" ("organization_id", "storage_key", "filename", "content_type", "size_bytes", "uploaded_by")
SELECT m."organization_id",
       m."storage_key",
       regexp_replace(m."storage_key", '^.*/', ''),
       'application/pdf',
       0,
       m."created_by"
  FROM "materials" m
 WHERE m."kind" = 'file' AND m."storage_key" IS NOT NULL
ON CONFLICT ("storage_key") DO NOTHING;

UPDATE "materials" m
   SET "file_id" = f."id"
  FROM "files" f
 WHERE f."storage_key" = m."storage_key";

ALTER TABLE "materials" DROP CONSTRAINT materials_kind_payload;
ALTER TABLE "materials" DROP CONSTRAINT "materials_uploaded_by_teacher_id_fkey";
ALTER TABLE "materials"
  DROP COLUMN "uploaded_by_teacher_id",
  DROP COLUMN "storage_key",
  ALTER COLUMN "created_by" SET NOT NULL;

ALTER TABLE "materials"
  ADD CONSTRAINT "materials_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "materials_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Un material es archivo o enlace, nunca ambos.
ALTER TABLE "materials"
  ADD CONSTRAINT materials_kind_payload CHECK (
    (kind = 'file' AND file_id IS NOT NULL AND url IS NULL)
    OR (kind = 'link' AND url IS NOT NULL AND file_id IS NULL)
  );

-- Es de un grupo o de un alumno (exactamente uno).
ALTER TABLE "materials"
  ADD CONSTRAINT materials_one_target CHECK (num_nonnulls(group_id, student_id) = 1);

-- Cada archivo se publica en un solo material.
CREATE UNIQUE INDEX "materials_file_id_key" ON "materials"("file_id");
CREATE INDEX "materials_group_id_idx" ON "materials"("group_id");
CREATE INDEX "materials_student_id_idx" ON "materials"("student_id");
