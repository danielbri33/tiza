-- Tareas programadas (cargo mensual, recordatorios…): recorren todos los
-- espacios. tiza_app no ve organizaciones sin app.org_id (RLS), así que esta
-- función con SECURITY DEFINER entrega SOLO los ids. Cada tarea después
-- trabaja dentro de withOrg(id), con RLS como siempre.
CREATE FUNCTION scheduled_job_organization_ids() RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT id FROM organizations ORDER BY created_at, id
$$;

REVOKE ALL ON FUNCTION scheduled_job_organization_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scheduled_job_organization_ids() TO tiza_app;
