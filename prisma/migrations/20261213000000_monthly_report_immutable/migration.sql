-- Reporte mensual: registro inmutable (SPEC §7).
-- Solo puede cambiar su envío: generated → sent | failed, failed → sent
-- (registrando sent_at al enviarse), y completar el PDF de reportes antiguos
-- que no lo tenían (storage_key NULL → valor). Nunca se borra.

CREATE FUNCTION monthly_report_immutable() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'El reporte mensual % es un registro inmutable y no se puede borrar', OLD.id
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF (NEW.id, NEW.organization_id, NEW.student_id, NEW.period, NEW.generated_by, NEW.created_at)
       IS DISTINCT FROM
     (OLD.id, OLD.organization_id, OLD.student_id, OLD.period, OLD.generated_by, OLD.created_at)
     OR (OLD.storage_key IS NOT NULL AND NEW.storage_key IS DISTINCT FROM OLD.storage_key)
     OR (OLD.sent_at IS NOT NULL AND NEW.sent_at IS DISTINCT FROM OLD.sent_at)
     OR (NEW.status IS DISTINCT FROM OLD.status AND NOT (
           (OLD.status = 'generated' AND NEW.status IN ('sent', 'failed'))
           OR (OLD.status = 'failed' AND NEW.status = 'sent')))
     OR (NEW.status = 'sent' AND NEW.sent_at IS NULL)
  THEN
    RAISE EXCEPTION 'El reporte mensual % es un registro inmutable: solo se registra su envío', OLD.id
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER monthly_reports_immutable
  BEFORE UPDATE OR DELETE ON "monthly_reports"
  FOR EACH ROW EXECUTE FUNCTION monthly_report_immutable();
