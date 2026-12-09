-- Campanita (Fase 7). Una alerta repetida (la tarea corre dos veces) no se
-- duplica: clave única por espacio + persona + dedupe_key.
ALTER TABLE "notifications" ADD COLUMN "dedupe_key" TEXT;

CREATE UNIQUE INDEX "notifications_organization_id_user_id_dedupe_key_key"
  ON "notifications"("organization_id", "user_id", "dedupe_key");

ALTER TABLE "notifications"
  ADD CONSTRAINT "notifications_kind_check" CHECK (char_length("kind") BETWEEN 1 AND 50),
  ADD CONSTRAINT "notifications_title_check" CHECK (char_length("title") BETWEEN 1 AND 120),
  ADD CONSTRAINT "notifications_body_check" CHECK (char_length("body") <= 500),
  -- Solo enlaces internos de la app (nunca a otro sitio): "/algo", pero no
  -- "//otro.cl" ni "/\otro.cl" (chr(92) es la barra invertida).
  ADD CONSTRAINT "notifications_link_internal" CHECK (
    "link" IS NULL OR (
      char_length("link") BETWEEN 2 AND 300
      AND left("link", 1) = '/'
      AND substr("link", 2, 1) NOT IN ('/', chr(92))
    )
  );

-- Además del aislamiento por espacio: cada persona lee y marca solo las suyas.
-- (Insertar sí puede cualquiera del espacio: las tareas avisan a otras personas.)
CREATE POLICY own_notifications_read ON "notifications" AS RESTRICTIVE FOR SELECT
  USING (user_id = app_current_user());
CREATE POLICY own_notifications_update ON "notifications" AS RESTRICTIVE FOR UPDATE
  USING (user_id = app_current_user());
CREATE POLICY own_notifications_delete ON "notifications" AS RESTRICTIVE FOR DELETE
  USING (user_id = app_current_user());
