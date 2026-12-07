-- Corrige dos funciones de la migración anterior.
-- En PL/pgSQL un CASE que menciona NEW.entry_id (o NEW.run_id) falla si la
-- fila no tiene esa columna o si NEW no existe (DELETE), aunque esa rama
-- no se use. Con IF, cada rama solo se evalúa cuando se ejecuta.

CREATE OR REPLACE FUNCTION journal_entry_must_balance() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  v_entry_id uuid;
  v_lines    int;
  v_balance  bigint;
BEGIN
  IF TG_TABLE_NAME = 'journal_entries' THEN
    v_entry_id := NEW.id;
  ELSE
    v_entry_id := NEW.entry_id;
  END IF;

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

CREATE OR REPLACE FUNCTION payroll_child_locked_when_approved() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  v_run_id uuid;
  v_status payroll_run_status;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_run_id := OLD.run_id;
  ELSE
    v_run_id := NEW.run_id;
  END IF;

  SELECT status INTO v_status FROM payroll_runs WHERE id = v_run_id;
  IF v_status IN ('approved', 'paid') THEN
    RAISE EXCEPTION 'La liquidación % está % y no se puede modificar (%)', v_run_id, v_status, TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;
