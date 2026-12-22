-- migrate:up

-- HR & Payroll, first part: companies, employees, monthly attendance, advances, the salary run, Management's
-- approval and payment. docs/payroll-design.md says why.
-- Salaries are private: rc_app and rc_report cannot read these tables. Everything is read through functions
-- that check who is asking.

-- Who is asking, as far as salaries go: 'management', 'HR', 'ACCOUNTS', or NULL for everyone else.
CREATE FUNCTION _pay_role(a actor) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN a.is_management THEN 'management'
              ELSE (SELECT position_code FROM positions WHERE id = a.position_id AND position_code IN ('HR', 'ACCOUNTS')) END
$$;
CREATE FUNCTION _require_pay(a actor, p_roles text[], p_action text) RETURNS text
LANGUAGE plpgsql STABLE AS $$
DECLARE v text := _pay_role(a);
BEGIN
  IF v IS NULL OR (v <> 'management' AND NOT v = ANY (p_roles)) THEN
    RAISE EXCEPTION '% is not for %', p_action, a.position_name USING ERRCODE = 'RC007';
  END IF;
  RETURN v;
END $$;

-- ------------------------------------------------------------------- tables

CREATE TABLE pay_settings (
  only_row          boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  month_days        numeric(4,1) NOT NULL DEFAULT 26 CHECK (month_days > 0),
  day_hours         numeric(4,1) NOT NULL DEFAULT 8 CHECK (day_hours > 0),
  pf_pct            numeric(5,2) NOT NULL DEFAULT 12,
  pf_ceiling        numeric(12,2) NOT NULL DEFAULT 25000,
  esi_pct           numeric(5,2) NOT NULL DEFAULT 0.75,
  esi_ceiling       numeric(12,2) NOT NULL DEFAULT 21000,
  pt_amount         numeric(12,2) NOT NULL DEFAULT 200,
  pt_from           numeric(12,2) NOT NULL DEFAULT 12000,
  advance_pct       numeric(5,2) NOT NULL DEFAULT 40,
  paid_leaves       numeric(4,1) NOT NULL DEFAULT 2,
  free_short_leaves int NOT NULL DEFAULT 2,
  min_daily_wage    numeric(10,2)
);
CALL _protect_table('pay_settings');
INSERT INTO pay_settings DEFAULT VALUES;

CREATE TABLE pay_companies (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code      text NOT NULL UNIQUE CHECK (btrim(code) <> ''),
  name      text NOT NULL UNIQUE CHECK (btrim(name) <> ''),
  has_pf    boolean NOT NULL,   -- registered for PF
  has_esi   boolean NOT NULL,
  is_active boolean NOT NULL DEFAULT true
);
CALL _protect_table('pay_companies');
INSERT INTO pay_companies (code, name, has_pf, has_esi) VALUES
  ('RC', 'Ray Colors', true, true), ('RN', 'Ray Nano', true, true), ('DT', 'Darteno', true, true), ('GF', 'Green Farms', false, false);

CREATE TABLE pay_employees (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  emp_code     text NOT NULL UNIQUE CHECK (btrim(emp_code) <> ''),
  company_id   bigint NOT NULL REFERENCES pay_companies,
  name         text NOT NULL CHECK (btrim(name) <> ''),
  kind         text NOT NULL CHECK (kind IN ('SF', 'VS')),
  department   text,
  designation  text,
  joined_on    date NOT NULL,
  left_on      date,
  rate         numeric(12,2) NOT NULL CHECK (rate > 0),        -- SF: monthly gross. VS: daily wage
  basic        numeric(12,2) CHECK (basic > 0 AND basic <= rate), -- Basic + DA, on the same footing
  has_pf       boolean NOT NULL,
  has_esi      boolean NOT NULL,
  uan          text,
  esic_no      text,
  bank_account text,
  ifsc         text,
  CHECK (left_on IS NULL OR left_on >= joined_on)
);
CALL _protect_table('pay_employees');

-- One company, one month, one group.
CREATE TABLE pay_runs (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id   bigint NOT NULL REFERENCES pay_companies,
  month        date NOT NULL CHECK (extract(day FROM month) = 1),
  kind         text NOT NULL CHECK (kind IN ('SF', 'VS')),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved')),
  return_note  text,
  submitted_by bigint REFERENCES app_users,
  submitted_at timestamptz,   -- once set, every change to the attendance is kept
  approved_by  bigint REFERENCES app_users,
  approved_at  timestamptz,
  UNIQUE (company_id, month, kind)
);
CALL _protect_table('pay_runs');

CREATE TABLE pay_lines (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id           bigint NOT NULL REFERENCES pay_runs,
  employee_id      bigint NOT NULL REFERENCES pay_employees,
  -- what HR enters
  present          numeric(4,1) NOT NULL DEFAULT 0,
  paid_leave       numeric(4,1) NOT NULL DEFAULT 0,
  unpaid_leave     numeric(4,1) NOT NULL DEFAULT 0,
  absent           numeric(4,1) NOT NULL DEFAULT 0,
  holidays         numeric(4,1) NOT NULL DEFAULT 0,
  short_leaves     int NOT NULL DEFAULT 0,
  hours            numeric(6,2) NOT NULL DEFAULT 0,
  loan_emi         numeric(12,2) NOT NULL DEFAULT 0,
  tds              numeric(12,2) NOT NULL DEFAULT 0,
  adjustment       numeric(12,2) NOT NULL DEFAULT 0,
  remark           text,
  -- what is worked out from it
  rate             numeric(12,2),
  paid_days        numeric(5,1),
  earned           numeric(12,2),
  absence_cut      numeric(12,2),
  wages            numeric(12,2),   -- what PF and ESI are worked out on
  pf               numeric(12,2),
  esi              numeric(12,2),
  pt               numeric(12,2),
  advance          numeric(12,2),
  brought_forward  numeric(12,2),
  round_off        numeric(12,2),
  net              numeric(12,2),
  -- what Accounts enters
  paid_on          date,
  paid_mode        text CHECK (paid_mode IN ('Bank', 'Cash', 'Cheque', 'UPI')),
  paid_ref         text,
  paid_by          bigint REFERENCES app_users,
  UNIQUE (run_id, employee_id),
  CHECK (adjustment = 0 OR btrim(coalesce(remark, '')) <> '')
);
CALL _protect_table('pay_lines');

CREATE TABLE pay_advances (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  employee_id bigint NOT NULL REFERENCES pay_employees,
  month       date NOT NULL,
  worked      numeric(6,2) NOT NULL,   -- days or hours so far, as HR counted them
  amount      numeric(12,2) NOT NULL CHECK (amount > 0),
  entered_by  bigint NOT NULL REFERENCES app_users,
  entered_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, month)
);
CALL _protect_table('pay_advances', true);

CREATE TABLE pay_changes (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id      bigint REFERENCES pay_runs,   -- NULL: a change of pay
  employee_id bigint NOT NULL REFERENCES pay_employees,
  what        text NOT NULL,
  old_value   text,
  new_value   text,
  reason      text NOT NULL,
  changed_by  bigint NOT NULL REFERENCES app_users,
  changed_at  timestamptz NOT NULL DEFAULT now()
);
CALL _protect_table('pay_changes', true);

REVOKE SELECT ON pay_settings, pay_companies, pay_employees, pay_runs, pay_lines, pay_advances, pay_changes FROM rc_app, rc_report;

-- --------------------------------------------------------------- the working

-- Works out one line from the attendance. An approved month is never worked out again.
CREATE FUNCTION _pay_work_out(p_line_id bigint) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  l pay_lines; r pay_runs; e pay_employees; c pay_companies; s pay_settings;
  v_days numeric := 0; v_earned numeric; v_cut numeric := 0; v_wages numeric;
  v_pf numeric := 0; v_esi numeric := 0; v_pt numeric := 0; v_advance numeric; v_owed numeric; v_exact numeric;
BEGIN
  SELECT * INTO l FROM pay_lines WHERE id = p_line_id;
  SELECT * INTO r FROM pay_runs WHERE id = l.run_id;
  IF r.status = 'approved' THEN RETURN; END IF;
  SELECT * INTO e FROM pay_employees WHERE id = l.employee_id;
  SELECT * INTO c FROM pay_companies WHERE id = r.company_id;
  SELECT * INTO s FROM pay_settings;
  IF e.kind = 'SF' THEN
    v_days := greatest(l.present + l.paid_leave + l.holidays - greatest(l.short_leaves - s.free_short_leaves, 0) * 0.5, 0);
    v_earned := round(e.rate * v_days / s.month_days, 2);
    v_cut := round(e.rate * l.absent * 0.5 / s.month_days, 2);
  ELSE
    v_earned := round(e.rate * l.hours / s.day_hours, 2);
  END IF;
  -- PF and ESI are worked out on Basic + DA, which is never less than half of the pay.
  v_wages := round(v_earned * greatest(coalesce(e.basic, 0), e.rate / 2) / e.rate, 2);
  IF e.has_pf AND c.has_pf THEN v_pf := round(least(v_wages, s.pf_ceiling) * s.pf_pct / 100); END IF;
  IF e.has_esi AND c.has_esi THEN v_esi := ceil(v_wages * s.esi_pct / 100); END IF;
  IF v_earned - v_cut >= s.pt_from THEN v_pt := s.pt_amount; END IF;
  SELECT coalesce(sum(amount), 0) INTO v_advance FROM pay_advances WHERE employee_id = e.id AND month = r.month;
  -- A negative net of the month before is taken from this one.
  SELECT coalesce((SELECT greatest(-p.net, 0) FROM pay_lines p JOIN pay_runs q ON q.id = p.run_id
                    WHERE p.employee_id = e.id AND q.status = 'approved' AND q.month < r.month ORDER BY q.month DESC LIMIT 1), 0) INTO v_owed;
  v_exact := v_earned - v_cut - v_pf - v_esi - v_pt - l.tds - l.loan_emi - v_advance - v_owed + l.adjustment;
  UPDATE pay_lines SET rate = e.rate, paid_days = CASE WHEN e.kind = 'SF' THEN v_days END, earned = v_earned, absence_cut = v_cut, wages = v_wages,
         pf = v_pf, esi = v_esi, pt = v_pt, advance = v_advance, brought_forward = v_owed, net = round(v_exact), round_off = round(v_exact) - v_exact
   WHERE id = p_line_id;
END $$;

-- After a change of pay, company or rate: every line that is not approved yet.
CREATE FUNCTION _pay_work_out_open(p_employee_id bigint DEFAULT NULL) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM _pay_work_out(l.id) FROM pay_lines l JOIN pay_runs r ON r.id = l.run_id
    WHERE r.status <> 'approved' AND (p_employee_id IS NULL OR l.employee_id = p_employee_id);
END $$;

-- ------------------------------------------------------------- set-up

CREATE FUNCTION save_pay_company(p_id bigint, p_code text, p_name text, p_has_pf boolean, p_has_esi boolean, p_active boolean) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id bigint := p_id;
BEGIN
  PERFORM _require_pay(_actor(), '{}', 'Changing companies');
  IF v_id IS NULL THEN
    INSERT INTO pay_companies (code, name, has_pf, has_esi)
    VALUES (upper(_require_text(p_code, 'Short code')), _require_text(p_name, 'Name'), p_has_pf, p_has_esi) RETURNING id INTO v_id;
  ELSE
    UPDATE pay_companies SET code = upper(_require_text(p_code, 'Short code')), name = _require_text(p_name, 'Name'),
           has_pf = p_has_pf, has_esi = p_has_esi, is_active = p_active WHERE id = v_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'There is no such company' USING ERRCODE = 'RC008'; END IF;
    PERFORM _pay_work_out_open();
  END IF;
  RETURN v_id;
END $$;

CREATE FUNCTION save_pay_settings(p_pf_pct numeric, p_pf_ceiling numeric, p_esi_pct numeric, p_esi_ceiling numeric, p_pt_amount numeric,
  p_pt_from numeric, p_advance_pct numeric, p_min_daily_wage numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM _require_pay(_actor(), '{}', 'Changing the salary rules');
  UPDATE pay_settings SET pf_pct = p_pf_pct, pf_ceiling = p_pf_ceiling, esi_pct = p_esi_pct, esi_ceiling = p_esi_ceiling,
         pt_amount = p_pt_amount, pt_from = p_pt_from, advance_pct = p_advance_pct, min_daily_wage = p_min_daily_wage WHERE only_row;
  PERFORM _pay_work_out_open();
END $$;

CREATE FUNCTION save_pay_employee(p_id bigint, p_emp_code text, p_company_id bigint, p_name text, p_kind text, p_department text, p_designation text,
  p_joined_on date, p_left_on date, p_rate numeric, p_basic numeric, p_has_pf boolean, p_has_esi boolean, p_uan text, p_esic_no text,
  p_bank_account text, p_ifsc text, p_reason text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_role text;
  o pay_employees;
  v_id bigint := p_id;
  v_code text := upper(_require_text(p_emp_code, 'Employee code'));
  v_name text := _require_text(p_name, 'Name');
BEGIN
  v_role := _require_pay(a, ARRAY['HR'], 'Changing employees');
  IF p_kind IS NULL OR p_kind NOT IN ('SF', 'VS') THEN RAISE EXCEPTION 'Choose SF or VS' USING ERRCODE = 'RC008'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pay_companies WHERE id = p_company_id AND is_active) THEN RAISE EXCEPTION 'Choose the company' USING ERRCODE = 'RC008'; END IF;
  IF p_joined_on IS NULL THEN RAISE EXCEPTION 'Enter the date of joining' USING ERRCODE = 'RC008'; END IF;
  IF p_left_on < p_joined_on THEN RAISE EXCEPTION 'The date of leaving is before the date of joining' USING ERRCODE = 'RC008'; END IF;
  IF p_rate IS NULL OR p_rate <= 0 THEN RAISE EXCEPTION '%', CASE p_kind WHEN 'SF' THEN 'Enter the monthly gross' ELSE 'Enter the daily wage' END USING ERRCODE = 'RC008'; END IF;
  IF p_basic IS NOT NULL AND (p_basic <= 0 OR p_basic > p_rate) THEN RAISE EXCEPTION 'Basic + DA cannot be more than the pay' USING ERRCODE = 'RC008'; END IF;
  IF v_id IS NULL THEN
    INSERT INTO pay_employees (emp_code, company_id, name, kind, department, designation, joined_on, left_on, rate, basic, has_pf, has_esi, uan, esic_no, bank_account, ifsc)
    VALUES (v_code, p_company_id, v_name, p_kind, _note(p_department), _note(p_designation), p_joined_on, p_left_on, p_rate, p_basic,
            p_has_pf, p_has_esi, _note(p_uan), _note(p_esic_no), _note(p_bank_account), upper(_note(p_ifsc))) RETURNING id INTO v_id;
    RETURN v_id;
  END IF;
  SELECT * INTO o FROM pay_employees WHERE id = v_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'There is no such employee' USING ERRCODE = 'RC008'; END IF;
  IF (o.company_id <> p_company_id OR o.kind <> p_kind)
     AND EXISTS (SELECT 1 FROM pay_lines l JOIN pay_runs r ON r.id = l.run_id WHERE l.employee_id = v_id AND r.status <> 'approved') THEN
    RAISE EXCEPTION '% is on a salary that is not approved yet. Change the company or group after that', o.name USING ERRCODE = 'RC008';
  END IF;
  IF o.rate <> p_rate OR o.basic IS DISTINCT FROM p_basic THEN
    IF v_role <> 'management' THEN RAISE EXCEPTION 'Only Management changes anyone''s pay' USING ERRCODE = 'RC007'; END IF;
    IF _note(p_reason) IS NULL THEN RAISE EXCEPTION 'Say why the pay is changing' USING ERRCODE = 'RC008'; END IF;
    IF o.rate <> p_rate THEN
      INSERT INTO pay_changes (employee_id, what, old_value, new_value, reason, changed_by)
      VALUES (v_id, 'Pay', trim_scale(o.rate)::text, trim_scale(p_rate)::text, _note(p_reason), a.user_id);
    END IF;
    IF o.basic IS DISTINCT FROM p_basic THEN
      INSERT INTO pay_changes (employee_id, what, old_value, new_value, reason, changed_by)
      VALUES (v_id, 'Basic + DA', trim_scale(o.basic)::text, trim_scale(p_basic)::text, _note(p_reason), a.user_id);
    END IF;
  END IF;
  UPDATE pay_employees SET emp_code = v_code, company_id = p_company_id, name = v_name, kind = p_kind, department = _note(p_department),
         designation = _note(p_designation), joined_on = p_joined_on, left_on = p_left_on, rate = p_rate, basic = p_basic,
         has_pf = p_has_pf, has_esi = p_has_esi, uan = _note(p_uan), esic_no = _note(p_esic_no), bank_account = _note(p_bank_account), ifsc = upper(_note(p_ifsc))
   WHERE id = v_id;
  PERFORM _pay_work_out_open(v_id);
  RETURN v_id;
END $$;

-- Rows pasted from the sheet. All are added, or none.
CREATE FUNCTION import_pay_employees(p_rows jsonb) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  x record;
  v_company bigint;
  v_n int := 0;
BEGIN
  PERFORM _require_pay(_actor(), ARRAY['HR'], 'Adding employees');
  FOR x IN SELECT * FROM jsonb_to_recordset(p_rows) AS t(code text, company text, name text, kind text, department text, designation text,
             joined_on date, rate numeric, basic numeric, has_pf boolean, has_esi boolean, bank_account text, ifsc text) LOOP
    v_n := v_n + 1;
    SELECT id INTO v_company FROM pay_companies WHERE is_active AND (upper(code) = upper(btrim(x.company)) OR lower(name) = lower(btrim(x.company)));
    IF v_company IS NULL THEN RAISE EXCEPTION 'Row %: there is no company %', v_n, x.company USING ERRCODE = 'RC008'; END IF;
    IF EXISTS (SELECT 1 FROM pay_employees WHERE emp_code = upper(btrim(x.code))) THEN
      RAISE EXCEPTION 'Row %: the employee code % is already in use', v_n, x.code USING ERRCODE = 'RC008';
    END IF;
    BEGIN
      PERFORM save_pay_employee(NULL, x.code, v_company, x.name, upper(btrim(x.kind)), x.department, x.designation, x.joined_on, NULL,
        x.rate, x.basic, x.has_pf, x.has_esi, NULL, NULL, x.bank_account, x.ifsc, NULL);
    EXCEPTION WHEN SQLSTATE 'RC008' THEN
      RAISE EXCEPTION 'Row %: %', v_n, SQLERRM USING ERRCODE = 'RC008';
    END;
  END LOOP;
  RETURN v_n;
END $$;

-- ------------------------------------------------------- the month's run

-- p_rows: what HR entered, one object for each person. p_reason: why, when it was submitted before.
CREATE FUNCTION save_pay_attendance(p_company_id bigint, p_month date, p_kind text, p_rows jsonb, p_reason text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  s pay_settings;
  r pay_runs;
  e pay_employees;
  o pay_lines;
  x record;
  v_month date := date_trunc('month', p_month);
  v_end date := date_trunc('month', p_month) + interval '1 month - 1 day';
  v_old jsonb;
  v_new jsonb;
  v_line bigint;
  v_key text;
BEGIN
  PERFORM _require_pay(a, ARRAY['HR'], 'Entering attendance');
  SELECT * INTO s FROM pay_settings;
  IF p_month IS NULL OR p_kind IS NULL OR p_kind NOT IN ('SF', 'VS') OR NOT EXISTS (SELECT 1 FROM pay_companies WHERE id = p_company_id AND is_active) THEN
    RAISE EXCEPTION 'Choose the company, the month and the group' USING ERRCODE = 'RC008';
  END IF;
  IF v_month > current_date THEN RAISE EXCEPTION 'That month has not started' USING ERRCODE = 'RC008'; END IF;
  INSERT INTO pay_runs (company_id, month, kind) VALUES (p_company_id, v_month, p_kind) ON CONFLICT (company_id, month, kind) DO NOTHING;
  SELECT * INTO r FROM pay_runs WHERE company_id = p_company_id AND month = v_month AND kind = p_kind FOR UPDATE;
  IF r.status <> 'draft' THEN
    RAISE EXCEPTION '%', CASE r.status WHEN 'submitted' THEN 'This salary is with Management. It can be changed if they return it' ELSE 'This salary is approved and cannot be changed' END
      USING ERRCODE = 'RC008';
  END IF;
  FOR x IN SELECT employee_id, coalesce(present, 0) AS present, coalesce(paid_leave, 0) AS paid_leave, coalesce(unpaid_leave, 0) AS unpaid_leave,
             coalesce(absent, 0) AS absent, coalesce(holidays, 0) AS holidays, coalesce(short_leaves, 0) AS short_leaves, coalesce(hours, 0) AS hours,
             coalesce(loan_emi, 0) AS loan_emi, coalesce(tds, 0) AS tds, coalesce(adjustment, 0) AS adjustment, _note(remark) AS remark
           FROM jsonb_to_recordset(p_rows) AS t(employee_id bigint, present numeric, paid_leave numeric, unpaid_leave numeric, absent numeric,
             holidays numeric, short_leaves int, hours numeric, loan_emi numeric, tds numeric, adjustment numeric, remark text) LOOP
    SELECT * INTO e FROM pay_employees WHERE id = x.employee_id AND company_id = p_company_id AND kind = p_kind
       AND joined_on <= v_end AND (left_on IS NULL OR left_on >= v_month);
    IF NOT FOUND THEN RAISE EXCEPTION 'Someone on this sheet is not in this company and group for that month. Open the sheet again' USING ERRCODE = 'RC008'; END IF;
    IF least(x.present, x.paid_leave, x.unpaid_leave, x.absent, x.holidays, x.short_leaves, x.hours, x.loan_emi, x.tds) < 0 THEN
      RAISE EXCEPTION '%: only the manual adjustment can be below zero', e.name USING ERRCODE = 'RC008';
    END IF;
    IF EXISTS (SELECT 1 FROM unnest(ARRAY[x.present, x.paid_leave, x.unpaid_leave, x.absent, x.holidays]) d WHERE d * 2 <> trunc(d * 2)) THEN
      RAISE EXCEPTION '%: days are whole or half', e.name USING ERRCODE = 'RC008';
    END IF;
    IF x.present + x.paid_leave + x.unpaid_leave + x.absent + x.holidays > extract(day FROM v_end) THEN
      RAISE EXCEPTION '%: the days add up to more than the month has', e.name USING ERRCODE = 'RC008';
    END IF;
    IF x.paid_leave > s.paid_leaves THEN
      RAISE EXCEPTION '%: at most % paid leaves in a month. Enter the rest as unpaid leave', e.name, trim_scale(s.paid_leaves) USING ERRCODE = 'RC008';
    END IF;
    IF x.hours > 400 THEN RAISE EXCEPTION '%: % hours is more than a month can hold', e.name, trim_scale(x.hours) USING ERRCODE = 'RC008'; END IF;
    IF x.adjustment <> 0 AND x.remark IS NULL THEN RAISE EXCEPTION '%: write why the pay is being adjusted', e.name USING ERRCODE = 'RC008'; END IF;

    SELECT * INTO o FROM pay_lines WHERE run_id = r.id AND employee_id = e.id;
    IF r.submitted_at IS NOT NULL THEN
      v_new := jsonb_build_object('Present days', trim_scale(x.present), 'Paid leave', trim_scale(x.paid_leave), 'Unpaid leave', trim_scale(x.unpaid_leave),
        'Absent', trim_scale(x.absent), 'Paid holidays', trim_scale(x.holidays), 'Short leaves', x.short_leaves, 'Hours', trim_scale(x.hours),
        'Loan EMI', trim_scale(x.loan_emi), 'TDS', trim_scale(x.tds), 'Manual adjustment', trim_scale(x.adjustment), 'Remark', x.remark);
      v_old := CASE WHEN o.id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('Present days', trim_scale(o.present), 'Paid leave', trim_scale(o.paid_leave),
        'Unpaid leave', trim_scale(o.unpaid_leave), 'Absent', trim_scale(o.absent), 'Paid holidays', trim_scale(o.holidays), 'Short leaves', o.short_leaves,
        'Hours', trim_scale(o.hours), 'Loan EMI', trim_scale(o.loan_emi), 'TDS', trim_scale(o.tds), 'Manual adjustment', trim_scale(o.adjustment), 'Remark', o.remark) END;
      FOR v_key IN SELECT k FROM jsonb_object_keys(v_new) k WHERE v_old -> k IS DISTINCT FROM v_new -> k LOOP
        CONTINUE WHEN o.id IS NULL AND coalesce(v_new ->> v_key, '0') = '0';
        IF _note(p_reason) IS NULL THEN RAISE EXCEPTION 'Say why you are changing what was already submitted' USING ERRCODE = 'RC008'; END IF;
        INSERT INTO pay_changes (run_id, employee_id, what, old_value, new_value, reason, changed_by)
        VALUES (r.id, e.id, v_key, v_old ->> v_key, v_new ->> v_key, _note(p_reason), a.user_id);
      END LOOP;
    END IF;

    INSERT INTO pay_lines (run_id, employee_id, present, paid_leave, unpaid_leave, absent, holidays, short_leaves, hours, loan_emi, tds, adjustment, remark)
    VALUES (r.id, e.id, x.present, x.paid_leave, x.unpaid_leave, x.absent, x.holidays, x.short_leaves, x.hours, x.loan_emi, x.tds, x.adjustment, x.remark)
    ON CONFLICT (run_id, employee_id) DO UPDATE SET present = excluded.present, paid_leave = excluded.paid_leave, unpaid_leave = excluded.unpaid_leave,
      absent = excluded.absent, holidays = excluded.holidays, short_leaves = excluded.short_leaves, hours = excluded.hours, loan_emi = excluded.loan_emi,
      tds = excluded.tds, adjustment = excluded.adjustment, remark = excluded.remark
    RETURNING id INTO v_line;
    PERFORM _pay_work_out(v_line);
  END LOOP;
  RETURN r.id;
END $$;

CREATE FUNCTION submit_pay_run(p_run_id bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  r pay_runs;
  v_missing text;
BEGIN
  PERFORM _require_pay(a, ARRAY['HR'], 'Submitting a salary');
  SELECT * INTO r FROM pay_runs WHERE id = p_run_id FOR UPDATE;
  IF r.id IS NULL OR r.status <> 'draft' THEN RAISE EXCEPTION 'This salary is not waiting to be submitted' USING ERRCODE = 'RC008'; END IF;
  SELECT string_agg(e.name, ', ' ORDER BY e.name) INTO v_missing FROM pay_employees e
   WHERE e.company_id = r.company_id AND e.kind = r.kind AND e.joined_on < r.month + interval '1 month' AND (e.left_on IS NULL OR e.left_on >= r.month)
     AND NOT EXISTS (SELECT 1 FROM pay_lines l WHERE l.run_id = r.id AND l.employee_id = e.id);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'No attendance is entered for %', CASE WHEN length(v_missing) > 120 THEN left(v_missing, 120) || '…' ELSE v_missing END USING ERRCODE = 'RC008';
  END IF;
  PERFORM _pay_work_out(id) FROM pay_lines WHERE run_id = r.id;
  UPDATE pay_runs SET status = 'submitted', return_note = NULL, submitted_by = a.user_id, submitted_at = now() WHERE id = r.id;
END $$;

CREATE FUNCTION return_pay_run(p_run_id bigint, p_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM _require_pay(_actor(), '{}', 'Returning a salary');
  UPDATE pay_runs SET status = 'draft', return_note = _require_text(p_note, 'What should be looked at') WHERE id = p_run_id AND status = 'submitted';
  IF NOT FOUND THEN RAISE EXCEPTION 'This salary is not waiting for approval' USING ERRCODE = 'RC008'; END IF;
END $$;

CREATE FUNCTION approve_pay_run(p_run_id bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  r pay_runs;
BEGIN
  PERFORM _require_pay(a, '{}', 'Approving a salary');
  SELECT * INTO r FROM pay_runs WHERE id = p_run_id FOR UPDATE;
  IF r.id IS NULL OR r.status <> 'submitted' THEN RAISE EXCEPTION 'This salary is not waiting for approval' USING ERRCODE = 'RC008'; END IF;
  -- Not a month saved by mistake and never submitted: only one that is on its way, or has something to carry forward.
  IF EXISTS (SELECT 1 FROM pay_runs q WHERE q.company_id = r.company_id AND q.kind = r.kind AND q.month < r.month AND q.status <> 'approved'
              AND (q.submitted_at IS NOT NULL OR EXISTS (SELECT 1 FROM pay_lines l WHERE l.run_id = q.id AND l.net < 0))) THEN
    RAISE EXCEPTION 'Approve the earlier month first' USING ERRCODE = 'RC008';
  END IF;
  UPDATE pay_runs SET status = 'approved', approved_by = a.user_id, approved_at = now() WHERE id = r.id;
  -- Later months now know what is carried forward.
  PERFORM _pay_work_out_open();
END $$;

CREATE FUNCTION mark_pay_paid(p_line_ids bigint[], p_paid_on date, p_mode text, p_ref text) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_n int;
BEGIN
  PERFORM _require_pay(a, ARRAY['ACCOUNTS'], 'Marking salaries paid');
  IF p_paid_on IS NULL OR p_paid_on > current_date THEN RAISE EXCEPTION 'Enter the day it was paid, not a later one' USING ERRCODE = 'RC008'; END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('Bank', 'Cash', 'Cheque', 'UPI') THEN RAISE EXCEPTION 'Choose how it was paid' USING ERRCODE = 'RC008'; END IF;
  UPDATE pay_lines l SET paid_on = p_paid_on, paid_mode = p_mode, paid_ref = _note(p_ref), paid_by = a.user_id
    FROM pay_runs r WHERE r.id = l.run_id AND r.status = 'approved' AND l.id = ANY (p_line_ids) AND l.paid_on IS NULL AND l.net > 0;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 OR v_n <> cardinality(p_line_ids) THEN
    RAISE EXCEPTION 'Some of these are not approved, are already paid, or have nothing to pay. Open the salary again' USING ERRCODE = 'RC008';
  END IF;
  RETURN v_n;
END $$;

CREATE FUNCTION save_pay_advance(p_employee_id bigint, p_month date, p_worked numeric, p_amount numeric) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  s pay_settings;
  e pay_employees;
  v_month date := date_trunc('month', p_month);
  v_earned numeric;
  v_limit numeric;
  v_given numeric;
  v_id bigint;
BEGIN
  PERFORM _require_pay(a, ARRAY['HR'], 'Entering an advance');
  SELECT * INTO s FROM pay_settings;
  SELECT * INTO e FROM pay_employees WHERE id = p_employee_id FOR UPDATE;
  IF e.id IS NULL OR p_month IS NULL THEN RAISE EXCEPTION 'Choose the person and the month' USING ERRCODE = 'RC008'; END IF;
  IF v_month > current_date OR e.joined_on >= v_month + interval '1 month' OR e.left_on < v_month THEN
    RAISE EXCEPTION '% was not working in that month', e.name USING ERRCODE = 'RC008';
  END IF;
  IF EXISTS (SELECT 1 FROM pay_runs WHERE company_id = e.company_id AND kind = e.kind AND month = v_month AND status <> 'draft') THEN
    RAISE EXCEPTION 'The salary of that month is already with Management' USING ERRCODE = 'RC008';
  END IF;
  SELECT amount INTO v_given FROM pay_advances WHERE employee_id = e.id AND month = v_month;
  IF v_given IS NOT NULL THEN
    RAISE EXCEPTION '% already has an advance of ₹% for that month, and it cannot be changed', e.name, trim_scale(v_given) USING ERRCODE = 'RC008';
  END IF;
  IF p_worked IS NULL OR p_worked <= 0 THEN RAISE EXCEPTION '%', CASE e.kind WHEN 'SF' THEN 'Enter the days worked so far' ELSE 'Enter the hours worked so far' END USING ERRCODE = 'RC008'; END IF;
  v_earned := e.rate * p_worked / CASE e.kind WHEN 'SF' THEN s.month_days ELSE s.day_hours END;
  v_limit := floor(least(CASE e.kind WHEN 'SF' THEN e.rate ELSE e.rate * s.month_days END * s.advance_pct / 100, v_earned));
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Enter the amount' USING ERRCODE = 'RC008'; END IF;
  IF p_amount > v_limit THEN
    RAISE EXCEPTION '% can have at most ₹% now: % per cent of a month''s pay, and no more than is earned so far', e.name, v_limit, trim_scale(s.advance_pct) USING ERRCODE = 'RC008';
  END IF;
  INSERT INTO pay_advances (employee_id, month, worked, amount, entered_by) VALUES (e.id, v_month, p_worked, p_amount, a.user_id) RETURNING id INTO v_id;
  PERFORM _pay_work_out_open(e.id);
  RETURN v_id;
END $$;

-- ------------------------------------------------------------- reading
-- The views are read only by the functions below, which decide what each person may see.

CREATE VIEW pay_employee_list AS
SELECT e.*, c.name AS company, c.code AS company_code,
       coalesce((CASE e.kind WHEN 'SF' THEN e.rate / s.month_days ELSE e.rate END) < s.min_daily_wage, false) AS below_minimum,
       e.has_esi AND greatest(coalesce(e.basic, 0), e.rate / 2) * CASE e.kind WHEN 'SF' THEN 1 ELSE s.month_days END > s.esi_ceiling AS over_esi_ceiling
  FROM pay_employees e JOIN pay_companies c ON c.id = e.company_id CROSS JOIN pay_settings s;

CREATE VIEW pay_run_list AS
SELECT r.*, c.name AS company, su.name AS submitted_by_name, au.name AS approved_by_name,
       coalesce(t.people, 0) AS people, coalesce(t.net_total, 0) AS net_total, coalesce(t.adjusted, 0) AS adjusted,
       coalesce(t.to_pay, 0) AS to_pay, coalesce(t.negative, 0) AS negative,
       (SELECT count(*)::int FROM pay_changes h WHERE h.run_id = r.id) AS changes
  FROM pay_runs r JOIN pay_companies c ON c.id = r.company_id
  LEFT JOIN app_users su ON su.id = r.submitted_by LEFT JOIN app_users au ON au.id = r.approved_by
  LEFT JOIN LATERAL (SELECT count(*)::int AS people, sum(greatest(l.net, 0)) AS net_total,
                            count(*) FILTER (WHERE l.adjustment <> 0)::int AS adjusted,
                            count(*) FILTER (WHERE l.paid_on IS NULL AND l.net > 0)::int AS to_pay,
                            count(*) FILTER (WHERE l.net < 0)::int AS negative
                       FROM pay_lines l WHERE l.run_id = r.id) t ON true;

CREATE VIEW pay_line_list AS
SELECT l.*, r.status, r.month, r.kind, r.company_id, c.name AS company, e.emp_code, e.name, e.department, e.designation,
       e.bank_account, e.ifsc, e.uan, e.esic_no,
       (SELECT count(*)::int FROM pay_changes h WHERE h.run_id = l.run_id AND h.employee_id = l.employee_id) AS changes
  FROM pay_lines l JOIN pay_runs r ON r.id = l.run_id JOIN pay_companies c ON c.id = r.company_id JOIN pay_employees e ON e.id = l.employee_id;

CREATE FUNCTION pay_companies_for_me() RETURNS SETOF pay_companies
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM _require_pay(_actor(), ARRAY['HR', 'ACCOUNTS'], 'Salaries');
  RETURN QUERY SELECT * FROM pay_companies ORDER BY id;
END $$;

CREATE FUNCTION pay_settings_for_me() RETURNS SETOF pay_settings
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s pay_settings; v_role text := _require_pay(_actor(), ARRAY['HR'], 'The salary rules');
BEGIN
  SELECT * INTO s FROM pay_settings;
  IF v_role <> 'management' THEN s.min_daily_wage := NULL; END IF;
  RETURN NEXT s;
END $$;

-- Who is below the minimum wage is for Management alone.
CREATE FUNCTION pay_employees_for_me() RETURNS SETOF pay_employee_list
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE x pay_employee_list; v_role text := _require_pay(_actor(), ARRAY['HR'], 'Employees');
BEGIN
  FOR x IN SELECT * FROM pay_employee_list v ORDER BY (v.left_on < current_date) NULLS FIRST, v.company_id, v.kind, v.name LOOP
    IF v_role <> 'management' THEN x.below_minimum := NULL; END IF;
    RETURN NEXT x;
  END LOOP;
END $$;

-- Accounts sees a salary once it is approved.
CREATE FUNCTION pay_runs_for_me() RETURNS SETOF pay_run_list
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_role text := _require_pay(_actor(), ARRAY['HR', 'ACCOUNTS'], 'Salaries');
BEGIN
  RETURN QUERY SELECT * FROM pay_run_list v WHERE v_role <> 'ACCOUNTS' OR v.status = 'approved' ORDER BY v.month DESC, v.company_id, v.kind;
END $$;

CREATE FUNCTION pay_lines_for_me(p_run_id bigint) RETURNS SETOF pay_line_list
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_role text := _require_pay(_actor(), ARRAY['HR', 'ACCOUNTS'], 'Salaries');
BEGIN
  RETURN QUERY SELECT * FROM pay_line_list v WHERE v.run_id = p_run_id AND (v_role <> 'ACCOUNTS' OR v.status = 'approved') ORDER BY v.name, v.id;
END $$;

-- The sheet HR fills: everyone working in that month, with what is entered so far.
CREATE FUNCTION pay_sheet(p_company_id bigint, p_month date, p_kind text)
RETURNS TABLE (employee_id bigint, emp_code text, name text, department text, line_id bigint, present numeric, paid_leave numeric, unpaid_leave numeric,
  absent numeric, holidays numeric, short_leaves int, hours numeric, loan_emi numeric, tds numeric, adjustment numeric, remark text, advance numeric, net numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  PERFORM _require_pay(_actor(), ARRAY['HR'], 'Attendance');
  RETURN QUERY
    SELECT e.id, e.emp_code, e.name, e.department, l.id, l.present, l.paid_leave, l.unpaid_leave, l.absent, l.holidays, l.short_leaves, l.hours,
           l.loan_emi, l.tds, l.adjustment, l.remark,
           coalesce((SELECT sum(v.amount) FROM pay_advances v WHERE v.employee_id = e.id AND v.month = date_trunc('month', p_month)), 0), l.net
      FROM pay_employees e
      LEFT JOIN pay_runs r ON r.company_id = e.company_id AND r.kind = e.kind AND r.month = date_trunc('month', p_month)
      LEFT JOIN pay_lines l ON l.run_id = r.id AND l.employee_id = e.id
     WHERE e.company_id = p_company_id AND e.kind = p_kind AND e.joined_on < date_trunc('month', p_month) + interval '1 month'
       AND (e.left_on IS NULL OR e.left_on >= date_trunc('month', p_month))
     ORDER BY e.name, e.id;
END $$;

CREATE FUNCTION pay_changes_for_me(p_run_id bigint)
RETURNS TABLE (id bigint, employee_id bigint, name text, what text, old_value text, new_value text, reason text, changed_by text, changed_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  PERFORM _require_pay(_actor(), ARRAY['HR'], 'The changes');
  RETURN QUERY SELECT h.id, h.employee_id, e.name, h.what, h.old_value, h.new_value, h.reason, u.name, h.changed_at
    FROM pay_changes h JOIN pay_employees e ON e.id = h.employee_id JOIN app_users u ON u.id = h.changed_by
   WHERE h.run_id IS NOT DISTINCT FROM p_run_id ORDER BY h.id DESC LIMIT 500;
END $$;

CREATE FUNCTION pay_advances_for_me()
RETURNS TABLE (id bigint, month date, emp_code text, name text, company text, kind text, worked numeric, amount numeric, entered_by text, entered_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  PERFORM _require_pay(_actor(), ARRAY['HR', 'ACCOUNTS'], 'Advances');
  RETURN QUERY SELECT v.id, v.month, e.emp_code, e.name, c.name, e.kind, v.worked, v.amount, u.name, v.entered_at
    FROM pay_advances v JOIN pay_employees e ON e.id = v.employee_id JOIN pay_companies c ON c.id = e.company_id JOIN app_users u ON u.id = v.entered_by
   ORDER BY v.month DESC, v.id DESC LIMIT 500;
END $$;

-- The numbers beside the menu. Zero for anyone salaries are not for.
CREATE FUNCTION pay_waiting() RETURNS TABLE (to_approve int, to_pay int, returned int)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_role text := _pay_role(_actor());
BEGIN
  RETURN QUERY SELECT
    CASE WHEN v_role = 'management' THEN (SELECT count(*)::int FROM pay_runs WHERE status = 'submitted') ELSE 0 END,
    CASE WHEN v_role = 'ACCOUNTS' THEN (SELECT count(*)::int FROM pay_run_list v WHERE v.status = 'approved' AND v.to_pay > 0) ELSE 0 END,
    CASE WHEN v_role = 'HR' THEN (SELECT count(*)::int FROM pay_runs WHERE status = 'draft' AND return_note IS NOT NULL) ELSE 0 END;
END $$;

GRANT EXECUTE ON FUNCTION save_pay_company, save_pay_settings, save_pay_employee, import_pay_employees, save_pay_attendance, submit_pay_run,
  return_pay_run, approve_pay_run, mark_pay_paid, save_pay_advance, pay_companies_for_me, pay_settings_for_me, pay_employees_for_me,
  pay_runs_for_me, pay_lines_for_me, pay_sheet, pay_changes_for_me, pay_advances_for_me, pay_waiting TO rc_app;

-- migrate:down
-- Forward-only.
