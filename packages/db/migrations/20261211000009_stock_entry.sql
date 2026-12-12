-- migrate:up

-- How stock enters the books: opening balance (once), goods inward, QC release, material return.

INSERT INTO doc_counters (series, prefix) VALUES ('goods_inward', 'GRN-');
INSERT INTO lot_counters (series, prefix) VALUES ('opening', 'OB');

-- ---------------------------------------------------------- opening balance
-- Loaded once, approved by Management, then locked for good. Lines are prepared as a draft and
-- touch no stock until approval, when every line becomes a movement.

CREATE TABLE opening_balance (
  id          int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'posted')),
  approved_by bigint REFERENCES app_users,
  approved_at timestamptz,
  CHECK ((status = 'posted') = (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);
CALL _protect_table('opening_balance');
INSERT INTO opening_balance DEFAULT VALUES;

CREATE TABLE opening_balance_lines (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id           bigint NOT NULL REFERENCES items,
  pool              text NOT NULL REFERENCES places,
  lot_no            text CHECK (lot_no IS NULL OR btrim(lot_no) <> ''),  -- empty: numbered OB00001… on approval
  sub_location_id   bigint NOT NULL REFERENCES sub_locations,
  kg                numeric(14,3) NOT NULL CHECK (kg > 0),
  bag_count         int NOT NULL,
  loose_kg          numeric(14,3) NOT NULL,
  cost_per_kg       numeric(14,4) NOT NULL CHECK (cost_per_kg >= 0 AND cost_per_kg <> 'NaN'),
  origin_date       date NOT NULL,
  supplier_batch_no text,
  entered_by        bigint NOT NULL REFERENCES app_users,
  entered_at        timestamptz NOT NULL DEFAULT now(),
  removed_by        bigint REFERENCES app_users,
  removed_at        timestamptz,
  lot_id            bigint REFERENCES stock_lots,
  movement_id       bigint REFERENCES movements
);
CALL _protect_table('opening_balance_lines');

CREATE FUNCTION _open_opening_balance() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT status FROM opening_balance FOR UPDATE) <> 'draft' THEN
    RAISE EXCEPTION 'The opening balance is approved and locked. Use a correction instead' USING ERRCODE = 'RC008';
  END IF;
END $$;

-- p_lines: [{"item_code","pool","lot_no","godown_code","bay_code","kg","bags","loose_kg","cost","origin_date","supplier_batch_no"}]
-- Codes, not ids, so that rows can come straight from a spreadsheet. One bad row refuses the whole paste.
CREATE FUNCTION add_opening_lines(p_lines jsonb) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  e record;
  x record;
  k record;
  v_item bigint;
  v_pool text;
  v_bay bigint;
  v_lot text;
  v_batch text;
  n int := 0;
BEGIN
  PERFORM _require_head(a, 'Preparing the opening balance');
  PERFORM _open_opening_balance();
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'There are no rows to add' USING ERRCODE = 'RC008';
  END IF;
  FOR e IN SELECT value, ordinality AS row_no FROM jsonb_array_elements(p_lines) WITH ORDINALITY LOOP
    SELECT * INTO x FROM jsonb_to_record(e.value) AS r(item_code text, pool text, lot_no text, godown_code text, bay_code text,
      kg numeric, bags int, loose_kg numeric, cost numeric, origin_date date, supplier_batch_no text);
    BEGIN
      SELECT id INTO v_item FROM items WHERE lower(item_code) = lower(btrim(x.item_code)) AND is_active;
      IF NOT FOUND THEN RAISE EXCEPTION 'item % does not exist', coalesce(x.item_code, '(empty)') USING ERRCODE = 'RC008'; END IF;
      SELECT code INTO v_pool FROM places WHERE is_pool AND lower(btrim(x.pool)) IN (lower(code), lower(name));
      IF NOT FOUND THEN RAISE EXCEPTION 'pool % does not exist', coalesce(x.pool, '(empty)') USING ERRCODE = 'RC008'; END IF;
      SELECT b.id INTO v_bay FROM sub_locations b JOIN godowns g ON g.id = b.godown_id
       WHERE lower(g.godown_code) = lower(btrim(x.godown_code)) AND lower(b.sub_location_code) = lower(btrim(x.bay_code))
         AND b.is_active AND g.is_active;
      IF NOT FOUND THEN RAISE EXCEPTION 'there is no bay % in godown %', x.bay_code, x.godown_code USING ERRCODE = 'RC008'; END IF;
      PERFORM _check_kg(x.kg, 'Quantity');
      SELECT * INTO k FROM _packing(v_item, x.kg, x.bags, x.loose_kg);
      IF x.cost IS NULL OR x.cost < 0 OR x.cost = 'NaN' OR x.cost <> round(x.cost, 4) THEN
        RAISE EXCEPTION 'cost per kg is missing or has more than 4 decimals' USING ERRCODE = 'RC008';
      END IF;
      IF x.origin_date IS NULL OR x.origin_date > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
        RAISE EXCEPTION 'origin date is missing or in the future' USING ERRCODE = 'RC008';
      END IF;
      v_lot := nullif(btrim(x.lot_no), '');
      v_batch := nullif(btrim(x.supplier_batch_no), '');
      IF EXISTS (SELECT 1 FROM opening_balance_lines l WHERE l.removed_at IS NULL AND l.lot_no = v_lot AND l.pool = v_pool AND l.item_id = v_item
                   AND (l.cost_per_kg, l.origin_date, l.supplier_batch_no) IS DISTINCT FROM (x.cost, x.origin_date, v_batch)) THEN
        RAISE EXCEPTION 'lot % is already listed with a different cost, date or batch', v_lot USING ERRCODE = 'RC008';
      END IF;
    EXCEPTION WHEN SQLSTATE 'RC008' THEN
      RAISE EXCEPTION 'Row %: %', e.row_no, SQLERRM USING ERRCODE = 'RC008';
    END;
    INSERT INTO opening_balance_lines (item_id, pool, lot_no, sub_location_id, kg, bag_count, loose_kg, cost_per_kg, origin_date, supplier_batch_no, entered_by)
    VALUES (v_item, v_pool, v_lot, v_bay, x.kg, k.p_bags, k.p_loose, x.cost, x.origin_date, v_batch, a.user_id);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

CREATE FUNCTION remove_opening_line(p_line_id bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
BEGIN
  PERFORM _require_head(a, 'Preparing the opening balance');
  PERFORM _open_opening_balance();
  UPDATE opening_balance_lines SET removed_by = a.user_id, removed_at = now() WHERE id = p_line_id AND removed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'That line is not in the draft' USING ERRCODE = 'RC008'; END IF;
END $$;

-- Where the production lot series carries on from the paper records. Only before go-live, only upwards.
CREATE FUNCTION set_last_lot_no(p_last int) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_now int;
BEGIN
  PERFORM _require_management(_actor(), 'Setting the last lot number');
  PERFORM _open_opening_balance();
  SELECT last_number INTO v_now FROM lot_counters WHERE series = 'production' FOR UPDATE;
  IF p_last IS NULL OR p_last < v_now OR p_last > 99998 THEN
    RAISE EXCEPTION 'The last lot number must be between % and 99998', v_now USING ERRCODE = 'RC008';
  END IF;
  UPDATE lot_counters SET last_number = p_last WHERE series = 'production';
END $$;

CREATE FUNCTION approve_opening_balance() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  l record;
  v_no text;
  v_lot bigint;
  v_move bigint;
  v_last int;
  n int := 0;
BEGIN
  PERFORM _require_management(a, 'Approving the opening balance');
  PERFORM _open_opening_balance();
  IF EXISTS (SELECT 1 FROM opening_balance_lines WHERE removed_at IS NULL AND entered_by = a.user_id) THEN
    RAISE EXCEPTION 'You entered some of these lines, so someone else in Management must approve' USING ERRCODE = 'RC004';
  END IF;
  -- An old lot number ahead of the counter would be given out a second time later.
  SELECT last_number INTO v_last FROM lot_counters WHERE series = 'production' FOR UPDATE;
  SELECT max(lot_no::int) AS top INTO l FROM opening_balance_lines WHERE removed_at IS NULL AND lot_no ~ '^[0-9]{5}$';
  IF l.top > v_last THEN
    RAISE EXCEPTION 'Lot % is listed, but the last lot number is set to %. Set it to at least %', lpad(l.top::text, 5, '0'),
      lpad(v_last::text, 5, '0'), l.top USING ERRCODE = 'RC008';
  END IF;
  FOR l IN SELECT * FROM opening_balance_lines WHERE removed_at IS NULL ORDER BY id LOOP
    v_no := coalesce(l.lot_no, allocate_lot_no('opening'));
    SELECT id INTO v_lot FROM stock_lots
     WHERE lot_no = v_no AND pool = l.pool AND item_id = l.item_id AND cost_per_kg = l.cost_per_kg AND origin_date = l.origin_date;
    IF NOT FOUND THEN
      v_lot := _create_lot(l.pool, l.item_id, 'opening', l.cost_per_kg, l.origin_date, l.supplier_batch_no, NULL, v_no);
    END IF;
    v_move := _move_in(a, v_lot, 'OPENING', l.sub_location_id, l.kg, l.bag_count, l.loose_kg, 'Opening balance', 'opening', 'OPENING');
    UPDATE opening_balance_lines SET lot_id = v_lot, movement_id = v_move, lot_no = v_no WHERE id = l.id;
    n := n + 1;
  END LOOP;
  IF n = 0 THEN RAISE EXCEPTION 'There are no lines to approve' USING ERRCODE = 'RC008'; END IF;
  UPDATE opening_balance SET status = 'posted', approved_by = a.user_id, approved_at = now();
  RETURN n;
END $$;

CREATE FUNCTION _opening_on_reverse(p_movement_id bigint, p_reason text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'The opening balance is locked. Raise a correction instead' USING ERRCODE = 'RC008';
END $$;

-- ------------------------------------------------------------ goods inward

CREATE TABLE goods_inward (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  grn_no      text NOT NULL UNIQUE,
  grn_date    date NOT NULL,
  supplier    text NOT NULL CHECK (btrim(supplier) <> ''),
  po_ref      text,
  received_by bigint NOT NULL REFERENCES app_users,
  received_at timestamptz NOT NULL DEFAULT now()
);
CALL _protect_table('goods_inward', true);

-- One line is one lot. Clearing, holding and rejecting are quantities on the line.
CREATE TABLE goods_inward_lines (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  goods_inward_id    bigint NOT NULL REFERENCES goods_inward,
  item_id            bigint NOT NULL REFERENCES items,
  kg_received        numeric(14,3) NOT NULL CHECK (kg_received > 0),
  bag_count          int NOT NULL,
  loose_kg           numeric(14,3) NOT NULL,
  supplier_batch_no  text NOT NULL CHECK (btrim(supplier_batch_no) <> ''),
  sub_location_id    bigint NOT NULL REFERENCES sub_locations,
  landed_rate_per_kg numeric(14,4) NOT NULL,
  kg_cleared         numeric(14,3) NOT NULL DEFAULT 0 CHECK (kg_cleared >= 0),
  kg_rejected        numeric(14,3) NOT NULL DEFAULT 0 CHECK (kg_rejected >= 0),
  kg_held            numeric(14,3) GENERATED ALWAYS AS (greatest(kg_received - kg_cleared - kg_rejected, 0)) STORED,
  lot_id             bigint NOT NULL UNIQUE REFERENCES stock_lots,
  movement_id        bigint NOT NULL UNIQUE REFERENCES movements,
  is_reversed        boolean NOT NULL DEFAULT false
);
CALL _protect_table('goods_inward_lines');
CREATE INDEX ON goods_inward_lines (goods_inward_id);

-- p_lines: [{"item_id","kg","bags","loose_kg","supplier_batch_no","sub_location_id","rate"}]
CREATE FUNCTION receive_goods(p_supplier text, p_po_ref text, p_grn_date date, p_lines jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_date date := coalesce(p_grn_date, (now() AT TIME ZONE 'Asia/Kolkata')::date);
  v_grn bigint;
  v_no text;
  v_lot bigint;
  m movements;
  v_move bigint;
  e record;
  x record;
BEGIN
  PERFORM _require_pool(a, 'QUARANTINE');
  PERFORM _require_text(p_supplier, 'Supplier');
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'A goods inward needs at least one line' USING ERRCODE = 'RC008';
  END IF;
  v_no := _next_doc_no('goods_inward');
  INSERT INTO goods_inward (grn_no, grn_date, supplier, po_ref, received_by)
  VALUES (v_no, v_date, btrim(p_supplier), nullif(btrim(p_po_ref), ''), a.user_id) RETURNING id INTO v_grn;

  FOR e IN SELECT value, ordinality AS row_no FROM jsonb_array_elements(p_lines) WITH ORDINALITY LOOP
    SELECT * INTO x FROM jsonb_to_record(e.value) AS r(item_id bigint, kg numeric, bags int, loose_kg numeric,
      supplier_batch_no text, sub_location_id bigint, rate numeric);
    IF NOT EXISTS (SELECT 1 FROM items WHERE id = x.item_id AND is_active) THEN
      RAISE EXCEPTION 'Line %: choose an item', e.row_no USING ERRCODE = 'RC008';
    END IF;
    IF x.rate IS NULL OR x.rate <= 0 THEN
      RAISE EXCEPTION 'Line %: the landed rate is mandatory', e.row_no USING ERRCODE = 'RC008';
    END IF;
    v_lot := _create_lot('QUARANTINE', x.item_id, 'purchased', x.rate, v_date, x.supplier_batch_no);
    v_move := _move_in(a, v_lot, 'SUPPLIER', x.sub_location_id, x.kg, x.bags, x.loose_kg, 'Received from ' || btrim(p_supplier), 'goods_inward', v_no);
    SELECT * INTO STRICT m FROM movements WHERE id = v_move;
    INSERT INTO goods_inward_lines (goods_inward_id, item_id, kg_received, bag_count, loose_kg, supplier_batch_no, sub_location_id, landed_rate_per_kg, lot_id, movement_id)
    VALUES (v_grn, x.item_id, m.qty_kg, m.bags, m.loose_kg, btrim(x.supplier_batch_no), x.sub_location_id, x.rate, v_lot, v_move);
  END LOOP;
  RETURN v_grn;
END $$;

-- -------------------------------------------------------------- QC release
-- Only positions marked can_release_qc decide. A store head cannot clear their own stock.

ALTER TABLE positions ADD COLUMN can_release_qc boolean NOT NULL DEFAULT false;
UPDATE positions SET can_release_qc = true WHERE position_code = 'QC_HEAD';

CREATE TABLE qc_decisions (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lot_id      bigint NOT NULL REFERENCES stock_lots,
  line_id     bigint REFERENCES goods_inward_lines,   -- empty for opening stock
  decision    text NOT NULL CHECK (decision IN ('clear', 'hold', 'reject')),
  kg          numeric(14,3) NOT NULL,
  note        text,
  movement_id bigint UNIQUE REFERENCES movements,
  decided_by  bigint NOT NULL REFERENCES app_users,
  position_id bigint NOT NULL REFERENCES positions,
  decided_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((decision = 'hold') = (movement_id IS NULL)),
  CHECK (decision = 'clear' OR (note IS NOT NULL AND btrim(note) <> ''))
);
CALL _protect_table('qc_decisions', true);
CREATE INDEX ON qc_decisions (lot_id);

-- Decides part or all of what one lot holds at one place. Cleared material goes to RM, rejected
-- material back to the supplier, and whatever is left stays in Quarantine.
CREATE FUNCTION qc_decide(
  p_location_id bigint, p_decision text, p_kg numeric, p_bags int, p_loose_kg numeric, p_note text,
  p_to_sub_location_id bigint DEFAULT NULL
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  s record;
  v_line bigint;
  v_ref text;
  v_move bigint;
  v_id bigint;
  v_note text := nullif(btrim(p_note), '');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM positions WHERE id = a.position_id AND can_release_qc) THEN
    RAISE EXCEPTION 'Only QC can release, hold or reject material; % cannot', a.position_name USING ERRCODE = 'RC007';
  END IF;
  SELECT sl.lot_id, sl.sub_location_id, sl.qty_kg, l.pool, l.lot_no INTO s
    FROM stock_locations sl JOIN stock_lots l ON l.id = sl.lot_id WHERE sl.id = p_location_id;
  IF NOT FOUND OR s.pool <> 'QUARANTINE' THEN
    RAISE EXCEPTION 'That material is not in Quarantine' USING ERRCODE = 'RC008';
  END IF;
  SELECT gl.id, g.grn_no INTO v_line, v_ref
    FROM goods_inward_lines gl JOIN goods_inward g ON g.id = gl.goods_inward_id WHERE gl.lot_id = s.lot_id FOR UPDATE OF gl;
  v_ref := coalesce(v_ref, s.lot_no);

  IF p_decision = 'clear' THEN
    v_move := _move_out(a, p_location_id, 'RM', coalesce(p_to_sub_location_id, s.sub_location_id), p_kg, p_bags, p_loose_kg,
      coalesce(v_note, 'QC passed'), 'qc', v_ref);
    UPDATE goods_inward_lines SET kg_cleared = kg_cleared + p_kg WHERE id = v_line;
  ELSIF p_decision = 'reject' THEN
    PERFORM _require_text(v_note, 'A note saying why');
    v_move := _move_out(a, p_location_id, 'SUPPLIER', NULL, p_kg, p_bags, p_loose_kg, v_note, 'qc', v_ref);
    UPDATE goods_inward_lines SET kg_rejected = kg_rejected + p_kg WHERE id = v_line;
  ELSIF p_decision = 'hold' THEN
    PERFORM _require_text(v_note, 'A note saying why');
  ELSE
    RAISE EXCEPTION 'Clear, hold or reject' USING ERRCODE = 'RC008';
  END IF;
  INSERT INTO qc_decisions (lot_id, line_id, decision, kg, note, movement_id, decided_by, position_id)
  VALUES (s.lot_id, v_line, p_decision, CASE WHEN p_decision = 'hold' THEN s.qty_kg ELSE p_kg END, v_note, v_move, a.user_id, a.position_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE FUNCTION _qc_on_reverse(p_movement_id bigint, p_reason text) RETURNS void
LANGUAGE sql AS $$
  UPDATE goods_inward_lines g
     SET kg_cleared  = g.kg_cleared  - CASE WHEN d.decision = 'clear'  THEN d.kg ELSE 0 END,
         kg_rejected = g.kg_rejected - CASE WHEN d.decision = 'reject' THEN d.kg ELSE 0 END
    FROM qc_decisions d WHERE d.movement_id = p_movement_id AND g.id = d.line_id;
$$;

CREATE FUNCTION _goods_inward_on_reverse(p_movement_id bigint, p_reason text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  g goods_inward_lines;
BEGIN
  SELECT * INTO STRICT g FROM goods_inward_lines WHERE movement_id = p_movement_id FOR UPDATE;
  IF g.kg_cleared > 0 OR g.kg_rejected > 0 THEN
    RAISE EXCEPTION 'QC has already decided on this material; reverse the QC decision first' USING ERRCODE = 'RC008';
  END IF;
  UPDATE goods_inward_lines SET is_reversed = true WHERE id = g.id;
END $$;

-- --------------------------------------------------------- material return
-- Unprocessed raw material coming back from a work order, into the lot it was issued from.

CREATE TABLE material_returns (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  issue_id    bigint NOT NULL REFERENCES material_issues,
  kg          numeric(14,3) NOT NULL CHECK (kg > 0),
  movement_id bigint NOT NULL UNIQUE REFERENCES movements,
  returned_by bigint NOT NULL REFERENCES app_users,
  returned_at timestamptz NOT NULL DEFAULT now()
);
CALL _protect_table('material_returns', true);
CREATE INDEX ON material_returns (issue_id);

-- What each issue really used: issued, less returned, with reversed entries left out.
-- Other modules read this for material loss and cost.
CREATE VIEW work_order_usage AS
SELECT i.id AS issue_id, i.work_order_id, i.lot_id, l.lot_no, l.item_id, l.pool, i.movement_id, i.issued_at, i.issued_by, i.cost_per_kg,
       i.kg_issued AS issued_kg, coalesce(r.kg, 0)::numeric(14,3) AS returned_kg,
       (i.kg_issued - coalesce(r.kg, 0))::numeric(14,3) AS net_kg
  FROM material_issues i
  JOIN stock_lots l ON l.id = i.lot_id
  LEFT JOIN (
    SELECT issue_id, sum(kg) AS kg FROM material_returns mr
     WHERE NOT EXISTS (SELECT 1 FROM movements x WHERE x.reverses_movement_id = mr.movement_id)
     GROUP BY issue_id
  ) r ON r.issue_id = i.id
 WHERE NOT EXISTS (SELECT 1 FROM movements x WHERE x.reverses_movement_id = i.movement_id);
GRANT SELECT ON work_order_usage TO rc_app, rc_report;

CREATE FUNCTION return_material(p_issue_id bigint, p_kg numeric, p_bags int, p_loose_kg numeric, p_sub_location_id bigint, p_reason text)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  w work_orders;
  u record;
  v_move bigint;
  v_id bigint;
BEGIN
  SELECT wo.* INTO w FROM work_orders wo JOIN material_issues i ON i.work_order_id = wo.id WHERE i.id = p_issue_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'That issue does not exist' USING ERRCODE = 'RC008'; END IF;
  PERFORM _open_work_order(w.id);      -- also makes returns on one work order take turns
  SELECT * INTO u FROM work_order_usage WHERE issue_id = p_issue_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'That issue was reversed' USING ERRCODE = 'RC008'; END IF;
  PERFORM _require_pool(a, u.pool);
  PERFORM _check_kg(p_kg, 'Quantity');
  IF p_kg > u.net_kg THEN
    RAISE EXCEPTION 'Only % kg of this issue is still out; % kg cannot come back', u.net_kg, p_kg::numeric(14,3) USING ERRCODE = 'RC001';
  END IF;
  v_move := _move_in(a, u.lot_id, 'PRODUCTION', p_sub_location_id, p_kg, p_bags, p_loose_kg, p_reason, 'return', w.wo_no);
  INSERT INTO material_returns (issue_id, kg, movement_id, returned_by) VALUES (p_issue_id, p_kg, v_move, a.user_id) RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE FUNCTION _issue_on_reverse(p_movement_id bigint, p_reason text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT returned_kg FROM work_order_usage WHERE movement_id = p_movement_id) > 0 THEN
    RAISE EXCEPTION 'Some of this issue was returned; reverse the return first' USING ERRCODE = 'RC008';
  END IF;
END $$;

UPDATE doc_types SET on_reverse = '_opening_on_reverse'      WHERE code = 'opening';
UPDATE doc_types SET on_reverse = '_goods_inward_on_reverse' WHERE code = 'goods_inward';
UPDATE doc_types SET on_reverse = '_qc_on_reverse'           WHERE code = 'qc';
UPDATE doc_types SET on_reverse = '_issue_on_reverse'        WHERE code = 'issue';

GRANT EXECUTE ON FUNCTION add_opening_lines, remove_opening_line, set_last_lot_no, approve_opening_balance,
  receive_goods, qc_decide, return_material TO rc_app;

-- migrate:down
-- Forward-only.
