-- Google Sheets → App (Fase 8): la pestaña Alumnos se edita desde la planilla.

-- Clave con la que el Apps Script firma (HMAC), cifrada por la app con
-- AES-256-GCM. Lo que llega firmado se hace con los permisos de quien la creó.
ALTER TABLE "sheet_connections"
  ADD COLUMN "script_key_enc" TEXT,
  ADD COLUMN "script_key_by" UUID REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Huella de lo último que la planilla y la app vieron igual (anti-eco y conflictos).
ALTER TABLE "sheet_row_links" ADD COLUMN "content_hash" TEXT;

-- Datos del alumno que esperan a que acepte la invitación.
ALTER TABLE "invitations"
  ADD COLUMN "student_level" TEXT,
  ADD COLUMN "student_school" TEXT,
  ADD CONSTRAINT "invitations_student_level_check"
    CHECK ("student_level" IS NULL OR char_length("student_level") <= 60),
  ADD CONSTRAINT "invitations_student_school_check"
    CHECK ("student_school" IS NULL OR char_length("student_school") <= 120);

-- El nombre es de la cuenta, que puede estar en varios espacios: un espacio no
-- debe cambiárselo a otro. RLS no deja ver los demás; esto solo responde sí o no.
CREATE FUNCTION user_in_other_organization(p_user uuid, p_org uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM memberships WHERE user_id = p_user AND organization_id <> p_org)
      OR EXISTS (SELECT 1 FROM students WHERE user_id = p_user AND organization_id <> p_org)
$$;

REVOKE ALL ON FUNCTION user_in_other_organization(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION user_in_other_organization(uuid, uuid) TO tiza_app;
