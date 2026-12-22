-- migrate:up

-- The Lab module, first part: every QC request, from asking for it to the locked report.
--   Received → Allocated → Testing → Review → Passed or Failed (→ Released on deviation)
-- It reads items, people, work orders and lots, and moves no stock. It joins the other modules at three points:
--   goods inward raises a request by itself; Quarantine is not cleared, and a lot is not loaded, until the Lab has passed it.
-- All of that only for items that have QC parameters. docs/lab-design.md says why.

-- The four new positions come from the seed file. The Technical Head and the Lab Incharge decide on purchased material.
UPDATE positions SET can_release_qc = true WHERE position_code = 'TECH_HEAD';

INSERT INTO doc_counters (series, prefix) VALUES ('lab_request', 'QC-');

-- Technical decisions: readings and locking.
CREATE FUNCTION _require_lab(a actor, p_action text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN PERFORM _require_position(a, ARRAY['LAB_INCHARGE', 'TECH_HEAD', 'QC_HEAD'], p_action); END $$;
-- The desk work around them, which the office may also do: tests, parameters, allocation.
CREATE FUNCTION _require_lab_desk(a actor, p_action text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN PERFORM _require_position(a, ARRAY['LAB_INCHARGE', 'TECH_HEAD', 'QC_HEAD', 'KD_OFFICE'], p_action); END $$;

-- ------------------------------------------------------------ tests and parameters

-- A test and its machine are one thing, as Ray Colors asked.
CREATE TABLE lab_tests (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name          text NOT NULL UNIQUE CHECK (btrim(name) <> ''),
  kind          text NOT NULL CHECK (kind IN ('number', 'judged')),
  unit          text,
  method        text,
  test_minutes  int NOT NULL CHECK (test_minutes BETWEEN 1 AND 10000),
  clean_minutes int NOT NULL DEFAULT 0 CHECK (clean_minutes BETWEEN 0 AND 10000),
  is_active     boolean NOT NULL DEFAULT true
);
CALL _protect_table('lab_tests');

CREATE TABLE lab_test_operators (
  test_id   bigint NOT NULL REFERENCES lab_tests,
  user_id   bigint NOT NULL REFERENCES app_users,
  is_active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (test_id, user_id)
);
CALL _protect_table('lab_test_operators');

CREATE TABLE lab_specs (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id    bigint NOT NULL REFERENCES items,
  test_id    bigint NOT NULL REFERENCES lab_tests,
  spec_type  text NOT NULL CHECK (spec_type IN ('target', 'range', 'max', 'min', 'report', 'judged')),
  target     numeric(14,4),
  tolerance  numeric(14,4),
  low        numeric(14,4),   -- worked out for a target, typed for a range or a minimum
  high       numeric(14,4),
  expected   text,            -- for a judged test, for example "Matches the standard"
  condition  text,            -- for example 190 °C / 2.16 kg
  dosage     text,            -- for example 2% in LDPE
  is_active  boolean NOT NULL DEFAULT true,
  changed_by bigint NOT NULL REFERENCES app_users,
  changed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (item_id, test_id),
  CHECK (low IS NULL OR high IS NULL OR low <= high)
);
CALL _protect_table('lab_specs');

-- What the report may declare about a product.
CREATE TABLE lab_items (
  item_id     bigint PRIMARY KEY REFERENCES items,
  filler_free boolean NOT NULL
);
CALL _protect_table('lab_items');

CREATE FUNCTION save_lab_test(p_id bigint, p_name text, p_kind text, p_unit text, p_method text, p_test_minutes int, p_clean_minutes int,
  p_operators bigint[], p_active boolean) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_id bigint := p_id;
BEGIN
  PERFORM _require_lab_desk(_actor(), 'Changing the lab''s tests');
  IF EXISTS (SELECT 1 FROM unnest(p_operators) o(id) LEFT JOIN app_users u ON u.id = o.id AND u.is_active WHERE u.id IS NULL) THEN
    RAISE EXCEPTION 'Choose operators who are in use' USING ERRCODE = 'RC008';
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO lab_tests (name, kind, unit, method, test_minutes, clean_minutes)
    VALUES (_require_text(p_name, 'Test name'), p_kind, _note(p_unit), _note(p_method), p_test_minutes, p_clean_minutes) RETURNING id INTO v_id;
  ELSE
    IF EXISTS (SELECT 1 FROM lab_tests t WHERE t.id = v_id AND t.kind <> p_kind
                AND (EXISTS (SELECT 1 FROM lab_specs WHERE test_id = v_id) OR EXISTS (SELECT 1 FROM lab_request_tests WHERE test_id = v_id))) THEN
      RAISE EXCEPTION 'This test is already in use, so it cannot change between a number and a judged test. Make a new test instead' USING ERRCODE = 'RC008';
    END IF;
    UPDATE lab_tests SET name = _require_text(p_name, 'Test name'), kind = p_kind, unit = _note(p_unit), method = _note(p_method),
           test_minutes = p_test_minutes, clean_minutes = p_clean_minutes, is_active = p_active WHERE id = v_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'There is no such test' USING ERRCODE = 'RC008'; END IF;
  END IF;
  UPDATE lab_test_operators SET is_active = (user_id = ANY (p_operators)) WHERE test_id = v_id;
  INSERT INTO lab_test_operators (test_id, user_id) SELECT DISTINCT v_id, o FROM unnest(p_operators) o ON CONFLICT DO NOTHING;
  RETURN v_id;
END $$;

-- p_a and p_b: target and tolerance, or lowest and highest, or one limit, by the type.
CREATE FUNCTION save_lab_spec(p_item_id bigint, p_test_id bigint, p_type text, p_a numeric, p_b numeric, p_expected text,
  p_condition text, p_dosage text, p_active boolean) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_kind text;
  v_id bigint;
BEGIN
  PERFORM _require_lab_desk(a, 'Changing QC parameters');
  SELECT kind INTO v_kind FROM lab_tests WHERE id = p_test_id;
  IF v_kind IS NULL OR NOT EXISTS (SELECT 1 FROM items WHERE id = p_item_id) THEN
    RAISE EXCEPTION 'Choose the product and the test' USING ERRCODE = 'RC008';
  END IF;
  IF (v_kind = 'judged') <> (p_type = 'judged') THEN
    RAISE EXCEPTION '%', CASE v_kind WHEN 'judged' THEN 'This test is judged by eye, so choose Judged' ELSE 'This test gives a number, so it cannot be Judged' END
      USING ERRCODE = 'RC008';
  END IF;
  IF p_type = 'target' AND (p_a IS NULL OR p_b IS NULL OR p_b < 0) THEN
    RAISE EXCEPTION 'Enter the target and the tolerance' USING ERRCODE = 'RC008';
  ELSIF p_type = 'target' AND p_a > 0 AND p_b > p_a THEN
    RAISE EXCEPTION 'The tolerance (%) is larger than the target (%). Check the two figures', trim_scale(p_b), trim_scale(p_a) USING ERRCODE = 'RC008';
  ELSIF p_type = 'range' AND (p_a IS NULL OR p_b IS NULL) THEN
    RAISE EXCEPTION 'Enter the lowest and the highest value' USING ERRCODE = 'RC008';
  ELSIF p_type = 'range' AND p_a > p_b THEN
    RAISE EXCEPTION 'The lowest value (%) is above the highest (%)', trim_scale(p_a), trim_scale(p_b) USING ERRCODE = 'RC008';
  ELSIF p_type IN ('max', 'min') AND p_a IS NULL THEN
    RAISE EXCEPTION 'Enter the limit' USING ERRCODE = 'RC008';
  END IF;
  INSERT INTO lab_specs AS s (item_id, test_id, spec_type, target, tolerance, low, high, expected, condition, dosage, is_active, changed_by)
  VALUES (p_item_id, p_test_id, p_type,
    CASE WHEN p_type = 'target' THEN p_a END, CASE WHEN p_type = 'target' THEN p_b END,
    CASE p_type WHEN 'target' THEN p_a - p_b WHEN 'range' THEN p_a WHEN 'min' THEN p_a END,
    CASE p_type WHEN 'target' THEN p_a + p_b WHEN 'range' THEN p_b WHEN 'max' THEN p_a END,
    CASE WHEN p_type = 'judged' THEN coalesce(_note(p_expected), 'Matches the standard') END, _note(p_condition), _note(p_dosage), p_active, a.user_id)
  ON CONFLICT (item_id, test_id) DO UPDATE SET spec_type = excluded.spec_type, target = excluded.target, tolerance = excluded.tolerance,
    low = excluded.low, high = excluded.high, expected = excluded.expected, condition = excluded.condition, dosage = excluded.dosage,
    is_active = excluded.is_active, changed_by = excluded.changed_by, changed_at = now()
  RETURNING s.id INTO v_id;
  RETURN v_id;
END $$;

CREATE FUNCTION set_filler_free(p_item_id bigint, p_filler_free boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM _require_lab(_actor(), 'Declaring a product filler free');
  INSERT INTO lab_items (item_id, filler_free) VALUES (p_item_id, p_filler_free)
  ON CONFLICT (item_id) DO UPDATE SET filler_free = excluded.filler_free;
END $$;

-- ------------------------------------------------------------------------ requests

CREATE TABLE lab_requests (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_no     text NOT NULL UNIQUE,
  kind           text NOT NULL CHECK (kind IN ('production', 'purchase', 'store')),
  stage          text NOT NULL,
  item_id        bigint NOT NULL REFERENCES items,
  work_order_id  bigint REFERENCES work_orders,
  lot_id         bigint REFERENCES stock_lots,
  batch_no       int CHECK (batch_no BETWEEN 1 AND 99),
  qty_kg         numeric(14,3) CHECK (qty_kg > 0),
  supplier       text,
  reference      text,
  remarks        text,
  status         text NOT NULL DEFAULT 'received'
                 CHECK (status IN ('received', 'allocated', 'testing', 'review', 'passed', 'failed', 'released', 'cancelled')),
  retest_of      bigint UNIQUE REFERENCES lab_requests,
  raised_by      bigint NOT NULL REFERENCES app_users,
  raised_at      timestamptz NOT NULL DEFAULT now(),
  locked_by      bigint REFERENCES app_users,
  locked_at      timestamptz,
  revision       int NOT NULL DEFAULT 0,
  filler_free    boolean,
  retained_at    text,
  release_reason text,
  released_by    bigint REFERENCES app_users,
  released_at    timestamptz,
  cancel_reason  text,
  CHECK ((kind, stage) IN (('production', 'initial'), ('production', 'in_process'), ('production', 'final'),
                           ('purchase', 'pre_shipment'), ('purchase', 'final_shipment'), ('store', 'check'))),
  CHECK ((kind = 'production') = (work_order_id IS NOT NULL)),
  CHECK (stage <> 'final_shipment' OR lot_id IS NOT NULL),
  CHECK (status NOT IN ('passed', 'failed', 'released') OR locked_at IS NOT NULL),
  CHECK (status <> 'released' OR (release_reason IS NOT NULL AND released_by IS NOT NULL))
);
CALL _protect_table('lab_requests');
CREATE INDEX ON lab_requests (work_order_id);
CREATE INDEX ON lab_requests (lot_id);

-- Each test of a request, with the parameters as they were when it was raised.
CREATE TABLE lab_request_tests (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id      bigint NOT NULL REFERENCES lab_requests,
  test_id         bigint NOT NULL REFERENCES lab_tests,
  spec_type       text NOT NULL,
  target          numeric(14,4),
  tolerance       numeric(14,4),
  low             numeric(14,4),
  high            numeric(14,4),
  expected        text,
  condition       text,
  dosage          text,
  operator_id     bigint REFERENCES app_users,
  seq             int,
  started_at      timestamptz,
  done_at         timestamptz,
  operator_value  numeric(14,4),
  operator_ok     boolean,
  operator_note   text,
  final_value     numeric(14,4),
  final_ok        boolean,          -- the Lab Incharge's judgement, for a judged test
  passed          boolean,          -- empty when the test is for information only
  finalised_by    bigint REFERENCES app_users,
  finalised_at    timestamptz,
  dropped_reason  text,
  UNIQUE (request_id, test_id)
);
CALL _protect_table('lab_request_tests');
CREATE INDEX ON lab_request_tests (operator_id) WHERE done_at IS NULL;

-- Every correction of a locked reading. Nothing here can be changed or removed.
CREATE TABLE lab_corrections (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_test_id bigint NOT NULL REFERENCES lab_request_tests,
  revision        int NOT NULL,
  old_value       numeric(14,4),
  new_value       numeric(14,4),
  old_ok          boolean,
  new_ok          boolean,
  reason          text NOT NULL CHECK (btrim(reason) <> ''),
  corrected_by    bigint NOT NULL REFERENCES app_users,
  corrected_at    timestamptz NOT NULL DEFAULT now()
);
CALL _protect_table('lab_corrections', true);

-- Readings are private until the report is locked, so the app never reads these tables itself: it asks the functions below.
REVOKE SELECT ON lab_request_tests, lab_corrections FROM rc_app;

CREATE FUNCTION _lab_has_specs(p_item_id bigint) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM lab_specs s JOIN lab_tests t ON t.id = s.test_id WHERE s.item_id = p_item_id AND s.is_active AND t.is_active)
$$;

CREATE FUNCTION _lab_new_request(p_kind text, p_stage text, p_item_id bigint, p_work_order_id bigint, p_lot_id bigint, p_batch_no int,
  p_qty_kg numeric, p_supplier text, p_reference text, p_remarks text, p_retest_of bigint) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE
  v_id bigint;
BEGIN
  INSERT INTO lab_requests (request_no, kind, stage, item_id, work_order_id, lot_id, batch_no, qty_kg, supplier, reference, remarks, retest_of, raised_by)
  VALUES (_next_doc_no('lab_request'), p_kind, p_stage, p_item_id, p_work_order_id, p_lot_id, p_batch_no, p_qty_kg,
          _note(p_supplier), _note(p_reference), _note(p_remarks), p_retest_of, (_actor()).user_id) RETURNING id INTO v_id;
  INSERT INTO lab_request_tests (request_id, test_id, spec_type, target, tolerance, low, high, expected, condition, dosage)
  SELECT v_id, s.test_id, s.spec_type, s.target, s.tolerance, s.low, s.high, s.expected, s.condition, s.dosage
    FROM lab_specs s JOIN lab_tests t ON t.id = s.test_id WHERE s.item_id = p_item_id AND s.is_active AND t.is_active ORDER BY s.id;
  -- A retest repeats every test of the failed report, also one that was added by hand.
  IF p_retest_of IS NOT NULL THEN
    INSERT INTO lab_request_tests (request_id, test_id, spec_type, target, tolerance, low, high, expected, condition, dosage)
    SELECT v_id, o.test_id, o.spec_type, o.target, o.tolerance, o.low, o.high, o.expected, o.condition, o.dosage
      FROM lab_request_tests o WHERE o.request_id = p_retest_of AND o.dropped_reason IS NULL ORDER BY o.id
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN v_id;
END $$;

CREATE FUNCTION raise_lab_request(p_kind text, p_stage text, p_work_order_id bigint, p_lot_id bigint, p_item_id bigint, p_batch_no int,
  p_qty_kg numeric, p_supplier text, p_reference text, p_remarks text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_item bigint := p_item_id;
  v_lot bigint;
  v_batch int;
  v_open text;
BEGIN
  IF p_kind = 'production' THEN
    PERFORM _require_position(a, ARRAY['PRODUCTION', 'PROD_HEAD', 'LAB_INCHARGE', 'TECH_HEAD', 'QC_HEAD'], 'Asking for Production QC');
    SELECT product_id INTO v_item FROM work_orders WHERE id = p_work_order_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose the lot' USING ERRCODE = 'RC008'; END IF;
    v_batch := coalesce(p_batch_no, 1);
    SELECT request_no INTO v_open FROM lab_requests r
     WHERE r.work_order_id = p_work_order_id AND r.stage = p_stage AND r.batch_no = v_batch AND r.status <> 'cancelled'
       AND (p_stage = 'final' OR r.status NOT IN ('passed', 'failed', 'released')) ORDER BY r.id DESC LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION '% is already there for this lot, batch % and stage. If it failed, ask for a retest on its own page',
        v_open, lpad(v_batch::text, 2, '0') USING ERRCODE = 'RC008';
    END IF;
  ELSIF p_kind = 'purchase' THEN
    PERFORM _require_position(a, ARRAY['PURCHASE', 'RM_HEAD', 'RM_INCHARGE', 'LAB_INCHARGE', 'TECH_HEAD', 'QC_HEAD'], 'Asking for Purchase QC');
    IF p_stage = 'final_shipment' THEN
      SELECT l.item_id, l.id INTO v_item, v_lot FROM stock_lots l WHERE l.id = p_lot_id AND l.pool = 'QUARANTINE' FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Choose a lot that is in Quarantine' USING ERRCODE = 'RC008'; END IF;
      SELECT request_no INTO v_open FROM lab_requests WHERE lot_id = v_lot AND stage = p_stage AND status <> 'cancelled' ORDER BY id DESC LIMIT 1;
      IF FOUND THEN RAISE EXCEPTION '% is already there for this lot', v_open USING ERRCODE = 'RC008'; END IF;
    ELSE
      PERFORM _require_text(p_supplier, 'Supplier');
    END IF;
  ELSIF p_kind = 'store' THEN
    PERFORM _require_position(a, ARRAY['TECH_HEAD', 'LAB_INCHARGE', 'QC_HEAD'], 'Asking for Store QC');
    IF p_lot_id IS NOT NULL THEN
      SELECT l.item_id, l.id INTO v_item, v_lot FROM stock_lots l WHERE l.id = p_lot_id;
    END IF;
  ELSE
    RAISE EXCEPTION 'Choose Production, Purchase or Store QC' USING ERRCODE = 'RC008';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM items WHERE id = v_item AND is_active) THEN
    RAISE EXCEPTION 'Choose the material' USING ERRCODE = 'RC008';
  END IF;
  RETURN _lab_new_request(p_kind, p_stage, v_item, CASE WHEN p_kind = 'production' THEN p_work_order_id END, v_lot, v_batch, p_qty_kg,
    p_supplier, p_reference, p_remarks, NULL);
END $$;

-- ------------------------------------------------------------- allocating and testing

CREATE FUNCTION _lab_open_request(p_id bigint) RETURNS lab_requests
LANGUAGE plpgsql AS $$
DECLARE
  r lab_requests;
BEGIN
  SELECT * INTO r FROM lab_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'There is no such request' USING ERRCODE = 'RC008'; END IF;
  IF r.status IN ('passed', 'failed', 'released', 'cancelled') THEN
    RAISE EXCEPTION '% is already %', r.request_no, CASE r.status WHEN 'cancelled' THEN 'cancelled' ELSE 'locked' END USING ERRCODE = 'RC008';
  END IF;
  RETURN r;
END $$;

-- The test row, with its request locked so that two people cannot act on it at once.
CREATE FUNCTION _lab_open_test(p_id bigint) RETURNS lab_request_tests
LANGUAGE plpgsql AS $$
DECLARE
  t lab_request_tests;
BEGIN
  PERFORM _lab_open_request((SELECT request_id FROM lab_request_tests WHERE id = p_id));
  SELECT * INTO t FROM lab_request_tests WHERE id = p_id FOR UPDATE;
  IF t.dropped_reason IS NOT NULL THEN RAISE EXCEPTION 'That test was taken off the request' USING ERRCODE = 'RC008'; END IF;
  RETURN t;
END $$;

-- Where an unlocked request stands, worked out from its tests.
CREATE FUNCTION _lab_sync(p_request_id bigint) RETURNS void
LANGUAGE sql AS $$
  UPDATE lab_requests r SET status = (
    SELECT CASE WHEN count(*) = 0 OR bool_or(operator_id IS NULL AND done_at IS NULL) THEN 'received'
                WHEN bool_and(done_at IS NOT NULL) THEN 'review'
                WHEN bool_or(started_at IS NOT NULL OR done_at IS NOT NULL) THEN 'testing' ELSE 'allocated' END
      FROM lab_request_tests WHERE request_id = r.id AND dropped_reason IS NULL)
   WHERE id = p_request_id AND locked_at IS NULL
$$;

CREATE FUNCTION allocate_lab_test(p_id bigint, p_operator_id bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t lab_request_tests;
BEGIN
  PERFORM _require_lab_desk(_actor(), 'Allocating tests');
  t := _lab_open_test(p_id);
  IF t.done_at IS NOT NULL THEN RAISE EXCEPTION 'That test is already done' USING ERRCODE = 'RC008'; END IF;
  IF NOT EXISTS (SELECT 1 FROM lab_test_operators o JOIN app_users u ON u.id = o.user_id
                  WHERE o.test_id = t.test_id AND o.user_id = p_operator_id AND o.is_active AND u.is_active) THEN
    RAISE EXCEPTION 'That operator is not listed for this test. Add them on Lab → Tests' USING ERRCODE = 'RC008';
  END IF;
  IF t.operator_id = p_operator_id THEN RETURN; END IF;   -- keeps their place and their running clock
  PERFORM pg_advisory_xact_lock(hashtextextended('lab queue ' || p_operator_id, 0));
  UPDATE lab_request_tests SET operator_id = p_operator_id, started_at = NULL,
         seq = (SELECT coalesce(max(seq), 0) + 1 FROM lab_request_tests WHERE operator_id = p_operator_id AND done_at IS NULL) WHERE id = p_id;
  PERFORM _lab_sync(t.request_id);
END $$;

-- One place up or down in that operator's queue.
CREATE FUNCTION move_lab_test(p_id bigint, p_up boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t lab_request_tests;
  n record;
BEGIN
  PERFORM _require_lab_desk(_actor(), 'Setting the sequence');
  t := _lab_open_test(p_id);
  IF t.operator_id IS NULL OR t.done_at IS NOT NULL THEN RAISE EXCEPTION 'That test is not in a queue' USING ERRCODE = 'RC008'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lab queue ' || t.operator_id, 0));
  SELECT seq INTO t.seq FROM lab_request_tests WHERE id = p_id;
  SELECT x.id, x.seq INTO n FROM lab_request_tests x JOIN lab_requests r ON r.id = x.request_id
   WHERE x.operator_id = t.operator_id AND x.done_at IS NULL AND x.dropped_reason IS NULL AND r.status <> 'cancelled'
     AND CASE WHEN p_up THEN x.seq < t.seq ELSE x.seq > t.seq END
   ORDER BY CASE WHEN p_up THEN -x.seq ELSE x.seq END LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE lab_request_tests SET seq = CASE id WHEN p_id THEN n.seq ELSE t.seq END WHERE id IN (p_id, n.id);
END $$;

-- Puts one more test on a request: from the product's parameters if it has that test, otherwise for information.
CREATE FUNCTION add_lab_request_test(p_request_id bigint, p_test_id bigint, p_condition text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r lab_requests;
  v_kind text;
  v_id bigint;
BEGIN
  PERFORM _require_lab(_actor(), 'Changing the tests of a request');
  r := _lab_open_request(p_request_id);
  SELECT kind INTO v_kind FROM lab_tests WHERE id = p_test_id AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Choose a test' USING ERRCODE = 'RC008'; END IF;
  INSERT INTO lab_request_tests (request_id, test_id, spec_type, target, tolerance, low, high, expected, condition, dosage)
  SELECT r.id, p_test_id, coalesce(s.spec_type, CASE v_kind WHEN 'judged' THEN 'judged' ELSE 'report' END), s.target, s.tolerance, s.low, s.high,
         coalesce(s.expected, CASE v_kind WHEN 'judged' THEN 'Matches the standard' END), coalesce(_note(p_condition), s.condition), s.dosage
    FROM (SELECT 1) x LEFT JOIN lab_specs s ON s.item_id = r.item_id AND s.test_id = p_test_id AND s.is_active
  ON CONFLICT (request_id, test_id) DO UPDATE SET dropped_reason = NULL WHERE lab_request_tests.dropped_reason IS NOT NULL
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN RAISE EXCEPTION 'That test is already on %', r.request_no USING ERRCODE = 'RC008'; END IF;
  PERFORM _lab_sync(r.id);
  RETURN v_id;
END $$;

CREATE FUNCTION drop_lab_request_test(p_id bigint, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t lab_request_tests;
BEGIN
  PERFORM _require_lab(_actor(), 'Changing the tests of a request');
  t := _lab_open_test(p_id);
  -- Once there is a reading it stays, so a bad result cannot be made to disappear.
  IF t.done_at IS NOT NULL THEN RAISE EXCEPTION 'That test is already done, so it stays on the report' USING ERRCODE = 'RC008'; END IF;
  UPDATE lab_request_tests SET dropped_reason = _require_text(p_reason, 'Reason') WHERE id = p_id;
  PERFORM _lab_sync(t.request_id);
END $$;

CREATE FUNCTION _require_own_test(a actor, t lab_request_tests) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF t.operator_id IS DISTINCT FROM a.user_id THEN PERFORM _require_lab(a, 'A test given to someone else'); END IF;
END $$;

CREATE FUNCTION start_lab_test(p_id bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  t lab_request_tests := _lab_open_test(p_id);
BEGIN
  PERFORM _require_own_test(a, t);
  IF t.done_at IS NOT NULL THEN RAISE EXCEPTION 'That test is already done' USING ERRCODE = 'RC008'; END IF;
  UPDATE lab_request_tests SET started_at = coalesce(started_at, now()) WHERE id = p_id;
  PERFORM _lab_sync(t.request_id);
END $$;

-- The operator enters a reading, or only says the test is done. Either way the Lab Incharge gives the final reading.
CREATE FUNCTION finish_lab_test(p_id bigint, p_value numeric, p_ok boolean, p_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  t lab_request_tests := _lab_open_test(p_id);
BEGIN
  PERFORM _require_own_test(a, t);
  IF t.finalised_at IS NOT NULL THEN RAISE EXCEPTION 'The Lab Incharge has already given the final reading' USING ERRCODE = 'RC008'; END IF;
  UPDATE lab_request_tests SET started_at = coalesce(started_at, now()), done_at = coalesce(done_at, now()),
         operator_value = CASE WHEN t.spec_type <> 'judged' THEN p_value END, operator_ok = CASE WHEN t.spec_type = 'judged' THEN p_ok END,
         operator_note = _note(p_note) WHERE id = p_id;
  PERFORM _lab_sync(t.request_id);
END $$;

-- ------------------------------------------------------- final readings and the lock

CREATE FUNCTION _lab_verdict(t lab_request_tests, p_value numeric, p_ok boolean) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF t.spec_type = 'judged' THEN
    IF p_ok IS NULL THEN RAISE EXCEPTION 'Choose Pass or Fail' USING ERRCODE = 'RC008'; END IF;
    RETURN p_ok;
  END IF;
  IF p_value IS NULL THEN RAISE EXCEPTION 'Enter the final reading' USING ERRCODE = 'RC008'; END IF;
  IF t.low IS NULL AND t.high IS NULL THEN RETURN NULL; END IF;
  RETURN (t.low IS NULL OR p_value >= t.low) AND (t.high IS NULL OR p_value <= t.high);
END $$;

CREATE FUNCTION set_lab_reading(p_id bigint, p_value numeric, p_ok boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  t lab_request_tests;
  v_passed boolean;
BEGIN
  PERFORM _require_lab(a, 'The final reading');
  t := _lab_open_test(p_id);
  v_passed := _lab_verdict(t, p_value, p_ok);
  UPDATE lab_request_tests SET final_value = CASE WHEN t.spec_type <> 'judged' THEN p_value END, final_ok = CASE WHEN t.spec_type = 'judged' THEN p_ok END,
         passed = v_passed, finalised_by = a.user_id, finalised_at = now(), started_at = coalesce(started_at, now()), done_at = coalesce(done_at, now())
   WHERE id = p_id;
  PERFORM _lab_sync(t.request_id);
  RETURN v_passed;
END $$;

CREATE FUNCTION lock_lab_report(p_id bigint, p_retained_at text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  r lab_requests;
  v record;
  v_status text;
BEGIN
  PERFORM _require_lab(a, 'Locking a report');
  r := _lab_open_request(p_id);
  SELECT count(*) AS tests, count(*) FILTER (WHERE finalised_at IS NULL) AS missing, bool_or(passed = false) AS failed INTO v
    FROM lab_request_tests WHERE request_id = p_id AND dropped_reason IS NULL;
  IF v.tests = 0 THEN RAISE EXCEPTION '% has no tests', r.request_no USING ERRCODE = 'RC008'; END IF;
  IF v.missing > 0 THEN RAISE EXCEPTION '% of % tests still need a final reading', v.missing, v.tests USING ERRCODE = 'RC008'; END IF;
  v_status := CASE WHEN v.failed THEN 'failed' ELSE 'passed' END;
  UPDATE lab_requests SET status = v_status, locked_by = a.user_id, locked_at = now(), retained_at = _note(p_retained_at),
         filler_free = (SELECT i.filler_free FROM lab_items i WHERE i.item_id = r.item_id) WHERE id = p_id;
  RETURN v_status;
END $$;

-- A reading that was typed wrongly. The old one is kept for good, and the report says it was revised.
CREATE FUNCTION correct_lab_reading(p_id bigint, p_value numeric, p_ok boolean, p_reason text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_reason text;
  t lab_request_tests;
  r lab_requests;
  v_passed boolean;
  v_status text;
BEGIN
  PERFORM _require_position(a, ARRAY['LAB_INCHARGE', 'TECH_HEAD'], 'Correcting a locked reading');
  v_reason := _require_text(p_reason, 'Reason');
  SELECT * INTO r FROM lab_requests WHERE id = (SELECT request_id FROM lab_request_tests WHERE id = p_id) FOR UPDATE;
  IF NOT FOUND OR r.status NOT IN ('passed', 'failed') THEN
    RAISE EXCEPTION 'Only a reading on a locked report is corrected' USING ERRCODE = 'RC008';
  END IF;
  IF EXISTS (SELECT 1 FROM lab_requests WHERE retest_of = r.id) THEN
    RAISE EXCEPTION '% was retested. The retest is the one that counts', r.request_no USING ERRCODE = 'RC008';
  END IF;
  SELECT * INTO t FROM lab_request_tests WHERE id = p_id AND dropped_reason IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'That test is not on the report' USING ERRCODE = 'RC008'; END IF;
  v_passed := _lab_verdict(t, p_value, p_ok);
  IF (CASE WHEN t.spec_type = 'judged' THEN p_ok = t.final_ok ELSE p_value = t.final_value END) THEN
    RAISE EXCEPTION 'That is the reading already there' USING ERRCODE = 'RC008';
  END IF;
  INSERT INTO lab_corrections (request_test_id, revision, old_value, new_value, old_ok, new_ok, reason, corrected_by)
  VALUES (p_id, r.revision + 1, t.final_value, CASE WHEN t.spec_type <> 'judged' THEN p_value END, t.final_ok,
          CASE WHEN t.spec_type = 'judged' THEN p_ok END, v_reason, a.user_id);
  UPDATE lab_request_tests SET final_value = CASE WHEN t.spec_type <> 'judged' THEN p_value END, final_ok = CASE WHEN t.spec_type = 'judged' THEN p_ok END,
         passed = v_passed, finalised_by = a.user_id, finalised_at = now() WHERE id = p_id;
  SELECT CASE WHEN bool_or(passed = false) THEN 'failed' ELSE 'passed' END INTO v_status FROM lab_request_tests WHERE request_id = r.id AND dropped_reason IS NULL;
  UPDATE lab_requests SET revision = revision + 1, status = v_status WHERE id = r.id;
  RETURN v_status;
END $$;

-- It is outside the limits and goes ahead anyway. The report keeps the measured values and says so.
CREATE FUNCTION release_lab_request(p_id bigint, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  r lab_requests;
BEGIN
  PERFORM _require_position(a, ARRAY['LAB_INCHARGE', 'TECH_HEAD'], 'Releasing on deviation');
  SELECT * INTO r FROM lab_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.status <> 'failed' THEN RAISE EXCEPTION 'Only a failed report is released on deviation' USING ERRCODE = 'RC008'; END IF;
  IF EXISTS (SELECT 1 FROM lab_requests WHERE retest_of = p_id) THEN
    RAISE EXCEPTION '% was retested. Decide on the retest', r.request_no USING ERRCODE = 'RC008';
  END IF;
  UPDATE lab_requests SET status = 'released', release_reason = _require_text(p_reason, 'Reason'), released_by = a.user_id, released_at = now() WHERE id = p_id;
END $$;

-- A new request for the same material after it was corrected, or when the result is doubted.
CREATE FUNCTION retest_lab_request(p_id bigint, p_remarks text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  r lab_requests;
BEGIN
  SELECT * INTO r FROM lab_requests WHERE id = p_id FOR UPDATE;
  PERFORM _require_position(a, CASE r.kind WHEN 'production' THEN ARRAY['LAB_INCHARGE', 'TECH_HEAD', 'QC_HEAD', 'PRODUCTION', 'PROD_HEAD']
    WHEN 'purchase' THEN ARRAY['LAB_INCHARGE', 'TECH_HEAD', 'QC_HEAD', 'PURCHASE'] ELSE ARRAY['LAB_INCHARGE', 'TECH_HEAD', 'QC_HEAD'] END, 'Asking for a retest');
  IF r.status IS DISTINCT FROM 'failed' THEN RAISE EXCEPTION 'Only a failed report is retested' USING ERRCODE = 'RC008'; END IF;
  IF EXISTS (SELECT 1 FROM lab_requests WHERE retest_of = p_id) THEN
    RAISE EXCEPTION '% was already retested', r.request_no USING ERRCODE = 'RC008';
  END IF;
  RETURN _lab_new_request(r.kind, r.stage, r.item_id, r.work_order_id, r.lot_id, r.batch_no, r.qty_kg, r.supplier, r.reference,
    _require_text(p_remarks, 'What was corrected'), r.id);
END $$;

CREATE FUNCTION cancel_lab_request(p_id bigint, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r lab_requests;
BEGIN
  PERFORM _require_lab(_actor(), 'Cancelling a request');
  r := _lab_open_request(p_id);
  -- A retest cannot be cancelled into nothing: the failed report it replaces would be forgotten.
  IF r.retest_of IS NOT NULL THEN RAISE EXCEPTION '% is the retest of a failed report, so it must be finished', r.request_no USING ERRCODE = 'RC008'; END IF;
  -- Nor can bad readings be thrown away before they are locked.
  IF EXISTS (SELECT 1 FROM lab_request_tests WHERE request_id = r.id AND done_at IS NOT NULL) THEN
    RAISE EXCEPTION '% already has results. Finish it and lock it', r.request_no USING ERRCODE = 'RC008';
  END IF;
  UPDATE lab_requests SET status = 'cancelled', cancel_reason = _require_text(p_reason, 'Reason') WHERE id = p_id;
END $$;

-- -------------------------------------------------------------------- what people may see

-- The lab's desk sees everything. An operator sees their own tests. Everyone else sees readings once the report is locked.
CREATE FUNCTION lab_tests_for_me() RETURNS TABLE (
  id bigint, request_id bigint, request_no text, request_status text, kind text, stage text, item_id bigint, item_code text, item_name text,
  lot_no text, batch_no int, test_id bigint, test text, test_kind text, unit text, method text, test_minutes int, clean_minutes int,
  spec_type text, target numeric, tolerance numeric, low numeric, high numeric, expected text, condition text, dosage text,
  operator_id bigint, operator text, mine boolean, seq int, started_at timestamptz, done_at timestamptz,
  operator_value numeric, operator_ok boolean, operator_note text, final_value numeric, final_ok boolean, passed boolean, finalised_at timestamptz,
  recent text, corrections jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  a actor := _actor();
  v_code text := (SELECT p.position_code FROM positions p WHERE p.id = a.position_id);
  v_desk boolean := a.is_management OR v_code IN ('LAB_INCHARGE', 'TECH_HEAD', 'QC_HEAD', 'KD_OFFICE');
BEGIN
  RETURN QUERY
  SELECT t.id, r.id, r.request_no, r.status, r.kind, r.stage, i.id, i.item_code::text, i.item_name::text,
         coalesce(w.lot_no, l.lot_no)::text, r.batch_no, x.id, x.name, x.kind, x.unit, x.method, x.test_minutes, x.clean_minutes,
         t.spec_type, t.target, t.tolerance, t.low, t.high, t.expected, t.condition, t.dosage,
         t.operator_id, u.name::text, t.operator_id = a.user_id, t.seq, t.started_at, t.done_at,
         CASE WHEN s.own THEN t.operator_value END, CASE WHEN s.own THEN t.operator_ok END, CASE WHEN s.own THEN t.operator_note END,
         CASE WHEN s.result THEN t.final_value END, CASE WHEN s.result THEN t.final_ok END, CASE WHEN s.result THEN t.passed END,
         CASE WHEN s.result THEN t.finalised_at END,
         -- The last five results of this test on this material, newest first, for the one who decides.
         CASE WHEN v_desk AND t.spec_type <> 'judged' AND r.locked_at IS NULL THEN (
           SELECT string_agg(trim_scale(h.final_value)::text, ', ' ORDER BY h.locked_at DESC) FROM (
             SELECT o.final_value, q.locked_at FROM lab_request_tests o JOIN lab_requests q ON q.id = o.request_id
              WHERE o.test_id = t.test_id AND q.item_id = r.item_id AND q.locked_at IS NOT NULL AND o.final_value IS NOT NULL
              ORDER BY q.locked_at DESC LIMIT 5) h) END,
         CASE WHEN v_desk OR r.locked_at IS NOT NULL THEN (
           SELECT jsonb_agg(jsonb_build_object('revision', c.revision, 'old_value', trim_scale(c.old_value)::text, 'new_value', trim_scale(c.new_value)::text,
                  'old_ok', c.old_ok, 'new_ok', c.new_ok, 'reason', c.reason, 'by', cu.name, 'at', c.corrected_at) ORDER BY c.id)
             FROM lab_corrections c JOIN app_users cu ON cu.id = c.corrected_by WHERE c.request_test_id = t.id) END
    FROM lab_request_tests t
    JOIN lab_requests r ON r.id = t.request_id
    JOIN lab_tests x ON x.id = t.test_id
    JOIN items i ON i.id = r.item_id
    LEFT JOIN work_orders w ON w.id = r.work_order_id
    LEFT JOIN stock_lots l ON l.id = r.lot_id
    LEFT JOIN app_users u ON u.id = t.operator_id
    CROSS JOIN LATERAL (SELECT v_desk OR t.operator_id IS NOT DISTINCT FROM a.user_id AS own,
                               v_desk OR (r.locked_at IS NOT NULL AND v_code <> 'LAB_OPERATOR') AS result) s
   WHERE t.dropped_reason IS NULL AND (v_code <> 'LAB_OPERATOR' OR t.operator_id = a.user_id);
END $$;

-- One row per request. How far it is, but never a reading.
CREATE VIEW lab_request_list AS
SELECT r.*, i.item_code, i.item_name, i.item_type, coalesce(w.lot_no, l.lot_no) AS lot_no, u.name AS raised_by_name, k.name AS locked_by_name,
       v.name AS released_by_name, o.request_no AS retest_of_no, n.request_no AS retested_by_no, n.id AS retested_by,
       t.tests, t.given, t.done, t.final
  FROM lab_requests r
  JOIN items i ON i.id = r.item_id
  JOIN app_users u ON u.id = r.raised_by
  LEFT JOIN work_orders w ON w.id = r.work_order_id
  LEFT JOIN stock_lots l ON l.id = r.lot_id
  LEFT JOIN app_users k ON k.id = r.locked_by
  LEFT JOIN app_users v ON v.id = r.released_by
  LEFT JOIN lab_requests o ON o.id = r.retest_of
  LEFT JOIN lab_requests n ON n.retest_of = r.id
  CROSS JOIN LATERAL (SELECT count(*)::int AS tests, count(x.operator_id)::int AS given, count(x.done_at)::int AS done, count(x.finalised_at)::int AS final
                        FROM lab_request_tests x WHERE x.request_id = r.id AND x.dropped_reason IS NULL) t;

-- ------------------------------------------------------------ joined to the other modules

-- Store → Lab: goods received raise their own request.
CREATE FUNCTION _lab_on_goods_inward() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  g goods_inward;
  v_item bigint := (SELECT item_id FROM stock_lots WHERE id = NEW.lot_id);
BEGIN
  IF _lab_has_specs(v_item) THEN
    SELECT * INTO g FROM goods_inward WHERE id = NEW.goods_inward_id;
    PERFORM _lab_new_request('purchase', 'final_shipment', v_item, NULL, NEW.lot_id, NULL, NEW.kg_received, g.supplier,
      concat_ws(', ', g.grn_no, g.po_ref, 'batch ' || NEW.supplier_batch_no), NULL, NULL);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER lab_request AFTER INSERT ON goods_inward_lines FOR EACH ROW EXECUTE FUNCTION _lab_on_goods_inward();

-- Lab → Store: nothing the Lab is testing, or has failed, is cleared for production. Hold and reject stay open.
CREATE FUNCTION _lab_before_clearing() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r lab_requests;
BEGIN
  IF NEW.decision <> 'clear' THEN RETURN NEW; END IF;
  SELECT * INTO r FROM lab_requests WHERE lot_id = NEW.lot_id AND stage = 'final_shipment' AND status <> 'cancelled' ORDER BY id DESC LIMIT 1;
  IF FOUND AND r.status NOT IN ('passed', 'released') THEN
    RAISE EXCEPTION '%', CASE r.status WHEN 'failed' THEN r.request_no || ' failed in the Lab. Reject the material, retest it, or have the Lab release it on deviation'
      ELSE r.request_no || ' is still with the Lab. Clear the material once its report is locked' END USING ERRCODE = 'RC008';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER lab_passed BEFORE INSERT ON qc_decisions FOR EACH ROW EXECUTE FUNCTION _lab_before_clearing();

-- Where each lot stands with Final QC: the latest report of each batch counts. Only lots the Lab has something to say about.
CREATE VIEW lab_lot_status AS
WITH latest AS (
  SELECT DISTINCT ON (work_order_id, batch_no) work_order_id, batch_no, request_no, status
    FROM lab_requests WHERE stage = 'final' AND status <> 'cancelled' ORDER BY work_order_id, batch_no, id DESC
)
SELECT w.id AS work_order_id, w.lot_no,
       CASE WHEN count(l.request_no) = 0 THEN 'none' WHEN bool_and(l.status IN ('passed', 'released')) THEN 'ok'
            WHEN bool_or(l.status = 'failed') THEN 'failed' ELSE 'testing' END AS qc,
       string_agg(l.request_no, ', ' ORDER BY l.batch_no) FILTER (WHERE l.status NOT IN ('passed', 'released')) AS waiting_on
  FROM work_orders w LEFT JOIN latest l ON l.work_order_id = w.id
 WHERE l.request_no IS NOT NULL
    OR EXISTS (SELECT 1 FROM lab_specs s JOIN lab_tests t ON t.id = s.test_id WHERE s.item_id = w.product_id AND s.is_active AND t.is_active)
 GROUP BY w.id;

-- Lab → Sales: a lot is loaded only after its Final QC.
CREATE FUNCTION _lab_before_loading() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  q lab_lot_status;
BEGIN
  SELECT x.* INTO q FROM stock_lots l JOIN lab_lot_status x ON x.work_order_id = l.source_work_order_id WHERE l.id = NEW.lot_id;
  IF FOUND AND q.qc <> 'ok' THEN
    RAISE EXCEPTION 'Lot % cannot be loaded: %', q.lot_no, CASE q.qc WHEN 'none' THEN 'Final QC has not been asked for. Production asks for it on Lab → Requests'
      WHEN 'failed' THEN q.waiting_on || ' failed Final QC' ELSE q.waiting_on || ' is still with the Lab' END USING ERRCODE = 'RC008';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER lab_passed BEFORE INSERT ON dispatch_lines FOR EACH ROW EXECUTE FUNCTION _lab_before_loading();

GRANT SELECT ON lab_lot_status, lab_request_list TO rc_app, rc_report;
GRANT EXECUTE ON FUNCTION lab_tests_for_me, save_lab_test, save_lab_spec, set_filler_free, raise_lab_request, allocate_lab_test, move_lab_test,
  add_lab_request_test, drop_lab_request_test, start_lab_test, finish_lab_test, set_lab_reading, lock_lab_report, correct_lab_reading,
  release_lab_request, retest_lab_request, cancel_lab_request TO rc_app;

-- migrate:down
-- Forward-only.
