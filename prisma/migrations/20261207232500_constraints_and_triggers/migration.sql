-- ════════════════════════════════════════════════════════════════════
-- Reglas que la base de datos garantiza aunque el código se equivoque.
-- (Prisma no sabe expresarlas: CHECK, EXCLUDE, índices parciales, triggers.)
-- ════════════════════════════════════════════════════════════════════


-- ── 1. Agenda: cero dobles reservas ─────────────────────────────────
-- tstzrange(inicio, fin) es un rango "[inicio, fin)": una clase que termina
-- a las 18:00 no choca con otra que empieza a las 18:00.
-- btree_gist permite combinar "=" (mismo profe) con "&&" (rangos se solapan).

ALTER TABLE "lessons"
  ADD CONSTRAINT lessons_time_order CHECK (ends_at > starts_at),
  ADD CONSTRAINT lessons_no_overlap_per_teacher EXCLUDE USING gist (
    teacher_id WITH =,
    tstzrange(starts_at, ends_at) WITH &&
  ) WHERE (status NOT IN ('cancelled_in_time', 'cancelled_late', 'cancelled_by_teacher'));

ALTER TABLE "slot_holds"
  ADD CONSTRAINT slot_holds_time_order CHECK (ends_at > starts_at),
  ADD CONSTRAINT slot_holds_no_overlap_per_teacher EXCLUDE USING gist (
    teacher_id WITH =,
    tstzrange(starts_at, ends_at) WITH &&
  ) WHERE (status = 'active');

ALTER TABLE "availability_exceptions"
  ADD CONSTRAINT availability_exceptions_time_order CHECK (ends_at > starts_at);

ALTER TABLE "availability_rules"
  ADD CONSTRAINT availability_rules_weekday CHECK (weekday BETWEEN 0 AND 6),
  ADD CONSTRAINT availability_rules_time_order CHECK (end_local > start_local);


-- ── 2. Montos y porcentajes válidos ─────────────────────────────────

ALTER TABLE "plans"            ADD CONSTRAINT plans_price_non_negative CHECK (price >= 0);
ALTER TABLE "teachers"         ADD CONSTRAINT teachers_rate_non_negative CHECK (default_hourly_rate >= 0);
ALTER TABLE "teacher_rates"    ADD CONSTRAINT teacher_rates_non_negative CHECK (hourly_rate >= 0);
ALTER TABLE "charges"          ADD CONSTRAINT charges_amount_positive CHECK (amount > 0);
ALTER TABLE "payments"         ADD CONSTRAINT payments_amount_positive CHECK (amount > 0);
ALTER TABLE "refunds"          ADD CONSTRAINT refunds_amount_positive CHECK (amount > 0);
ALTER TABLE "discounts"        ADD CONSTRAINT discounts_bp_range CHECK (percent_bp BETWEEN 0 AND 10000);
ALTER TABLE "withholding_rates" ADD CONSTRAINT withholding_bp_range CHECK (rate_bp BETWEEN 0 AND 10000);
ALTER TABLE "payroll_runs"     ADD CONSTRAINT payroll_runs_bp_range CHECK (withholding_rate_bp BETWEEN 0 AND 10000);
ALTER TABLE "groups"           ADD CONSTRAINT groups_capacity_positive CHECK (capacity > 0),
                               ADD CONSTRAINT groups_duration_positive CHECK (duration_minutes > 0);
ALTER TABLE "packages"         ADD CONSTRAINT packages_credits_positive CHECK (credits_minutes_total > 0);

-- Nota de 1,0 a 7,0 guardada en décimas.
ALTER TABLE "submissions"
  ADD CONSTRAINT submissions_score_range CHECK (score_tenths IS NULL OR score_tenths BETWEEN 10 AND 70);

-- Un material es archivo (storage_key) o enlace (url).
ALTER TABLE "materials"
  ADD CONSTRAINT materials_kind_payload CHECK (
    (kind = 'file' AND storage_key IS NOT NULL) OR (kind = 'link' AND url IS NOT NULL)
  );

-- Un solo apoderado responsable de pago por alumno.
CREATE UNIQUE INDEX student_guardians_one_payer
  ON "student_guardians" (student_id) WHERE is_payer;


-- ── 3. Ledger: cada línea es debe o haber, y el asiento suma cero ────

ALTER TABLE "journal_lines"
  ADD CONSTRAINT journal_lines_one_side CHECK (
    (debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0)
  );

-- Se revisa al final de la transacción (DEFERRED), así un asiento se
-- inserta línea por línea y solo importa que al hacer COMMIT cuadre.
CREATE FUNCTION journal_entry_must_balance() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  v_entry_id uuid := CASE TG_TABLE_NAME WHEN 'journal_entries' THEN NEW.id ELSE NEW.entry_id END;
  v_lines    int;
  v_balance  bigint;
BEGIN
  SELECT count(*), coalesce(sum(debit - credit), 0)
    INTO v_lines, v_balance
    FROM journal_lines
   WHERE entry_id = v_entry_id;

  IF v_lines < 2 THEN
    RAISE EXCEPTION 'El asiento % necesita al menos 2 líneas (tiene %)', v_entry_id, v_lines
      USING ERRCODE = 'check_violation';
  END IF;
  IF v_balance <> 0 THEN
    RAISE EXCEPTION 'El asiento % no suma cero (debe - haber = %)', v_entry_id, v_balance
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER journal_entries_balanced
  AFTER INSERT ON "journal_entries"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION journal_entry_must_balance();

CREATE CONSTRAINT TRIGGER journal_lines_balanced
  AFTER INSERT ON "journal_lines"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION journal_entry_must_balance();


-- ── 4. Ledger inmutable: nada se edita ni se borra ──────────────────
-- Dos barreras: la app no tiene permiso, y además un trigger lo rechaza
-- para cualquiera (incluido el dueño). Los errores se corrigen con un
-- asiento de reverso.

REVOKE UPDATE, DELETE, TRUNCATE ON "journal_entries", "journal_lines" FROM tiza_app;

CREATE FUNCTION ledger_is_append_only() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'El ledger no se edita ni se borra (%): usa un asiento de reverso', TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END
$$;

CREATE TRIGGER journal_entries_append_only
  BEFORE UPDATE OR DELETE ON "journal_entries"
  FOR EACH ROW EXECUTE FUNCTION ledger_is_append_only();

CREATE TRIGGER journal_lines_append_only
  BEFORE UPDATE OR DELETE ON "journal_lines"
  FOR EACH ROW EXECUTE FUNCTION ledger_is_append_only();


-- ── 5. Liquidaciones aprobadas: inmutables ──────────────────────────
-- Una liquidación aprobada solo puede pasar a "pagada" (registrando paid_at).
-- Una pagada ya no cambia. Las correcciones van como ajustes en el período
-- siguiente.

CREATE FUNCTION payroll_run_locked_when_approved() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status NOT IN ('approved', 'paid') THEN
    RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.status = 'approved'
     AND NEW.status = 'paid'
     AND (NEW.organization_id, NEW.period_id, NEW.teacher_id, NEW.gross, NEW.withholding_rate_bp,
          NEW.withholding, NEW.net, NEW.prepared_by, NEW.approved_by, NEW.approved_at)
         IS NOT DISTINCT FROM
         (OLD.organization_id, OLD.period_id, OLD.teacher_id, OLD.gross, OLD.withholding_rate_bp,
          OLD.withholding, OLD.net, OLD.prepared_by, OLD.approved_by, OLD.approved_at)
  THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'La liquidación % está % y no se puede modificar', OLD.id, OLD.status
    USING ERRCODE = 'insufficient_privilege';
END
$$;

CREATE TRIGGER payroll_runs_locked
  BEFORE UPDATE OR DELETE ON "payroll_runs"
  FOR EACH ROW EXECUTE FUNCTION payroll_run_locked_when_approved();

-- Tampoco se tocan sus líneas ni sus ajustes.
CREATE FUNCTION payroll_child_locked_when_approved() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  v_run_id uuid := CASE TG_OP WHEN 'DELETE' THEN OLD.run_id ELSE NEW.run_id END;
  v_status payroll_run_status;
BEGIN
  SELECT status INTO v_status FROM payroll_runs WHERE id = v_run_id;
  IF v_status IN ('approved', 'paid') THEN
    RAISE EXCEPTION 'La liquidación % está % y no se puede modificar (%)', v_run_id, v_status, TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END
$$;

CREATE TRIGGER payroll_lines_locked
  BEFORE INSERT OR UPDATE OR DELETE ON "payroll_lines"
  FOR EACH ROW EXECUTE FUNCTION payroll_child_locked_when_approved();

CREATE TRIGGER payroll_adjustments_locked
  BEFORE INSERT OR UPDATE OR DELETE ON "payroll_adjustments"
  FOR EACH ROW EXECUTE FUNCTION payroll_child_locked_when_approved();
