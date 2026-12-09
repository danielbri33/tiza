-- Procesador del outbox (Fase 8): reintentos con espera creciente.
-- next_attempt_at: cuándo se puede volver a intentar (y "arriendo" mientras se
-- procesa, para que dos ejecuciones no tomen el mismo evento).
ALTER TABLE "outbox_events"
  ADD COLUMN "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now();

ALTER TABLE "outbox_events"
  ADD CONSTRAINT "outbox_events_attempts_check" CHECK ("attempts" >= 0);

CREATE INDEX "outbox_events_pending_due_idx"
  ON "outbox_events" ("organization_id", "next_attempt_at", "id")
  WHERE "status" = 'pending';

-- El procesador recorre los espacios con eventos pendientes que ya tocan.
-- Como scheduled_job_organization_ids, entrega SOLO ids: después todo se hace
-- dentro de withOrg(id), con RLS.
CREATE FUNCTION outbox_due_organization_ids(p_now timestamptz) RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT organization_id FROM outbox_events
  WHERE status = 'pending' AND next_attempt_at <= p_now
$$;

REVOKE ALL ON FUNCTION outbox_due_organization_ids(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION outbox_due_organization_ids(timestamptz) TO tiza_app;
