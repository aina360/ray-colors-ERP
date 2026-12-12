-- migrate:up

-- The Work orders module, following the sheet Ray Colors kept in Excel: one row per lot, with what
-- was ordered, what was produced, what was issued and what came back, and the difference.
-- It owns the 'closure' document: material coming out of production into FG, Washing, Scrap,
-- Reusable, Chips or Off Batch. Stock only ever changes through the store contract.

ALTER TABLE work_orders
  ADD COLUMN rework_kg         numeric(14,3) NOT NULL DEFAULT 0 CHECK (rework_kg >= 0),
  ADD COLUMN production_note   text,
  ADD COLUMN packing_note      text,
  ADD COLUMN remarks           text,
  ADD COLUMN adjustment_kg     numeric(14,3) NOT NULL DEFAULT 0,
  ADD COLUMN adjustment_reason text,
  ADD CHECK (adjustment_kg = 0 OR (adjustment_reason IS NOT NULL AND btrim(adjustment_reason) <> ''));

-- Every change to an order after it was made, so the sheet's history is never lost.
CREATE TABLE work_order_changes (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  work_order_id bigint NOT NULL REFERENCES work_orders,
  field         text NOT NULL,
  old_value     text,
  new_value     text,
  reason        text NOT NULL CHECK (btrim(reason) <> ''),
  changed_by    bigint NOT NULL REFERENCES app_users,
  changed_at    timestamptz NOT NULL DEFAULT now()
);
CALL _protect_table('work_order_changes', true);
CREATE INDEX ON work_order_changes (work_order_id);

CREATE FUNCTION _note(p_value text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT nullif(btrim(p_value), '') $$;

-- A signed weight: an adjustment can add to or take from what is still to be produced.
CREATE FUNCTION _check_signed_kg(p_value numeric, p_label text) RETURNS void
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF p_value IS NULL OR p_value = 'NaN' OR abs(p_value) >= 100000000000 THEN
    RAISE EXCEPTION '% must be a weight: got %', p_label, p_value USING ERRCODE = 'RC008';
  END IF;
  IF p_value <> round(p_value, 3) THEN
    RAISE EXCEPTION '% has more than 3 decimal places: %', p_label, p_value USING ERRCODE = 'RC008';
  END IF;
END $$;

-- --------------------------------------------------------------- a new order

DROP FUNCTION create_work_order(bigint, numeric, date);
CREATE FUNCTION create_work_order(
  p_product_id bigint, p_planned_kg numeric, p_target_date date DEFAULT NULL, p_rework_kg numeric DEFAULT 0,
  p_production_note text DEFAULT NULL, p_packing_note text DEFAULT NULL, p_remarks text DEFAULT NULL
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_id bigint;
BEGIN
  PERFORM _require_head(a, 'Creating a work order');
  PERFORM _check_kg(p_planned_kg, 'Quantity required');
  PERFORM _check_kg(coalesce(p_rework_kg, 0), 'Rework quantity', true);
  IF NOT EXISTS (SELECT 1 FROM items WHERE id = p_product_id AND item_type = 'FG' AND is_active) THEN
    RAISE EXCEPTION 'A work order is for an active finished good' USING ERRCODE = 'RC008';
  END IF;
  INSERT INTO work_orders (wo_no, lot_no, product_id, planned_kg, target_date, created_by, rework_kg, production_note, packing_note, remarks)
  VALUES (_next_doc_no('work_order'), allocate_lot_no(), p_product_id, p_planned_kg, p_target_date, a.user_id,
          coalesce(p_rework_kg, 0), _note(p_production_note), _note(p_packing_note), _note(p_remarks))
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- ------------------------------------------------------------- change an order

CREATE FUNCTION update_work_order(
  p_work_order_id bigint, p_planned_kg numeric, p_target_date date, p_rework_kg numeric,
  p_production_note text, p_packing_note text, p_remarks text, p_reason text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_reason text := _require_text(p_reason, 'Reason');
  w work_orders;
  n work_orders;
BEGIN
  PERFORM _require_head(a, 'Changing a work order');
  w := _open_work_order(p_work_order_id);
  PERFORM _check_kg(p_planned_kg, 'Quantity required');
  PERFORM _check_kg(coalesce(p_rework_kg, 0), 'Rework quantity', true);
  UPDATE work_orders SET planned_kg = p_planned_kg, target_date = p_target_date, rework_kg = coalesce(p_rework_kg, 0),
         production_note = _note(p_production_note), packing_note = _note(p_packing_note), remarks = _note(p_remarks)
   WHERE id = w.id RETURNING * INTO n;
  INSERT INTO work_order_changes (work_order_id, field, old_value, new_value, reason, changed_by)
  SELECT w.id, f, o, v, v_reason, a.user_id
    FROM (VALUES
      ('Quantity required', w.planned_kg::text, n.planned_kg::text),
      ('Required by date', w.target_date::text, n.target_date::text),
      ('Rework quantity from FG', w.rework_kg::text, n.rework_kg::text),
      ('Special production instruction', w.production_note, n.production_note),
      ('Special packing instruction', w.packing_note, n.packing_note),
      ('Special remarks', w.remarks, n.remarks)
    ) AS c(f, o, v)
   WHERE o IS DISTINCT FROM v;
END $$;

-- What is still to be produced can be settled without producing it: a few kg short is accepted,
-- or more is wanted. Final pending = quantity required - completed - adjustment.
CREATE FUNCTION adjust_work_order(p_work_order_id bigint, p_kg numeric, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_reason text := _require_text(p_reason, 'Reason');
  w work_orders;
BEGIN
  PERFORM _require_head(a, 'Adjusting a work order');
  w := _open_work_order(p_work_order_id);
  PERFORM _check_signed_kg(p_kg, 'Adjustment');
  UPDATE work_orders SET adjustment_kg = p_kg, adjustment_reason = CASE WHEN p_kg = 0 THEN NULL ELSE v_reason END WHERE id = w.id;
  INSERT INTO work_order_changes (work_order_id, field, old_value, new_value, reason, changed_by)
  VALUES (w.id, 'Quantity adjustment to complete', w.adjustment_kg::text, p_kg::text, v_reason, a.user_id);
END $$;

-- ------------------------------------------------------------ material back

-- What came out of production: finished goods, and washing, scrap or reusable given back.
-- Every line becomes stock under the order's own lot number, at the average cost of what was issued.
-- p_lines: [{"pool": "FG", "kg": "480", "bags": null, "loose_kg": null, "sub_location_id": 3}, ...]
CREATE FUNCTION record_work_order_output(p_work_order_id bigint, p_lines jsonb, p_note text DEFAULT NULL) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  w work_orders;
  v_cost numeric;
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_line jsonb;
  v_pool text;
  v_kg numeric;
  v_lot bigint;
  v_count int := 0;
BEGIN
  w := _open_work_order(p_work_order_id);
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'Enter at least one line' USING ERRCODE = 'RC008';
  END IF;
  SELECT round(sum(net_kg * cost_per_kg) / nullif(sum(net_kg), 0), 4) INTO v_cost
    FROM work_order_usage WHERE work_order_id = w.id;
  IF v_cost IS NULL THEN
    RAISE EXCEPTION 'Nothing has been issued to % yet, so what comes out of it has no cost. Issue the material first', w.wo_no
      USING ERRCODE = 'RC008';
  END IF;
  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    v_pool := v_line->>'pool';
    IF v_pool IS NULL OR v_pool NOT IN ('FG', 'WASHING', 'SCRAP', 'REUSABLE', 'CHIPS', 'OFF_BATCH') THEN
      RAISE EXCEPTION 'Material from production can go to FG, Washing, Scrap, Reusable, Chips or Off Batch, not %', coalesce(v_pool, 'nowhere')
        USING ERRCODE = 'RC002';
    END IF;
    PERFORM _require_pool(a, v_pool);
    v_kg := (v_line->>'kg')::numeric;
    SELECT id INTO v_lot FROM stock_lots
     WHERE source_work_order_id = w.id AND pool = v_pool AND item_id = w.product_id AND cost_per_kg = v_cost
       AND origin_date = v_today AND parent_lot_id IS NULL;
    IF v_lot IS NULL THEN
      v_lot := store_create_lot(v_pool, w.product_id, 'produced', v_cost, v_today, NULL, w.id);
    END IF;
    PERFORM store_move_in(v_lot, 'PRODUCTION', (v_line->>'sub_location_id')::bigint, v_kg,
      (v_line->>'bags')::int, (v_line->>'loose_kg')::numeric,
      coalesce(_note(p_note), CASE v_pool WHEN 'FG' THEN 'Production' ELSE 'Given back from production' END), 'closure', w.wo_no);
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END $$;

-- An output can be reversed (from the Movements screen) only while its order is open.
CREATE FUNCTION _work_order_on_reverse(p_movement_id bigint, p_reason text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_status text;
BEGIN
  SELECT w.status INTO v_status FROM movements m JOIN work_orders w ON w.wo_no = m.doc_ref WHERE m.id = p_movement_id FOR UPDATE OF w;
  IF v_status IS DISTINCT FROM 'open' THEN
    RAISE EXCEPTION 'That work order is no longer open, so what came out of it stays as it is' USING ERRCODE = 'RC008';
  END IF;
END $$;
UPDATE doc_types SET on_reverse = '_work_order_on_reverse' WHERE code = 'closure';

-- ---------------------------------------------------------------- the sheet

CREATE VIEW work_order_outputs AS
SELECT m.id AS movement_id, w.id AS work_order_id, w.wo_no, w.lot_no, m.to_place AS pool, m.qty_kg, m.bags, m.loose_kg,
       m.to_location_id, m.reason, m.moved_at, m.user_id, m.cost_per_kg
  FROM movements m
  JOIN work_orders w ON w.wo_no = m.doc_ref
 WHERE m.doc_type = 'closure' AND m.from_place = 'PRODUCTION' AND NOT m.is_reversal
   AND NOT EXISTS (SELECT 1 FROM movements x WHERE x.reverses_movement_id = m.id);
GRANT SELECT ON work_order_outputs TO rc_app, rc_report;

-- One row per order, with the columns of the Excel sheet, in its order.
CREATE VIEW work_order_register AS
WITH used AS (
  SELECT work_order_id,
         sum(net_kg) AS total_kg,
         sum(net_kg * cost_per_kg) AS value,
         sum(net_kg) FILTER (WHERE pool = 'RM') AS rm_kg,
         sum(net_kg) FILTER (WHERE pool = 'FG') AS fg_kg,
         sum(net_kg) FILTER (WHERE pool = 'WASHING') AS washing_kg,
         sum(net_kg) FILTER (WHERE pool = 'REJECTION') AS rejection_kg,
         sum(net_kg) FILTER (WHERE pool NOT IN ('RM', 'FG', 'WASHING', 'REJECTION')) AS other_kg
    FROM work_order_usage GROUP BY work_order_id
), back AS (
  SELECT work_order_id,
         sum(qty_kg) FILTER (WHERE pool = 'FG') AS fg_kg,
         sum(qty_kg) FILTER (WHERE pool = 'WASHING') AS washing_kg,
         sum(qty_kg) FILTER (WHERE pool = 'SCRAP') AS scrap_kg,
         sum(qty_kg) FILTER (WHERE pool = 'REUSABLE') AS reusable_kg,
         sum(qty_kg) FILTER (WHERE pool NOT IN ('FG', 'WASHING', 'SCRAP', 'REUSABLE')) AS other_kg
    FROM work_order_outputs GROUP BY work_order_id
), sums AS (
  SELECT w.*,
         coalesce(b.fg_kg, 0) AS completed_kg,
         coalesce(u.rm_kg, 0) AS rm_issued_kg, coalesce(u.fg_kg, 0) AS fg_issued_kg,
         coalesce(u.washing_kg, 0) AS washing_issued_kg, coalesce(u.rejection_kg, 0) AS rejection_used_kg,
         coalesce(u.other_kg, 0) AS other_issued_kg, coalesce(u.total_kg, 0) AS issued_kg, coalesce(u.value, 0) AS issued_value,
         coalesce(b.washing_kg, 0) AS washing_given_kg, coalesce(b.scrap_kg, 0) AS scrap_added_kg,
         coalesce(b.reusable_kg, 0) AS reusable_given_kg, coalesce(b.other_kg, 0) AS other_given_kg
    FROM work_orders w LEFT JOIN used u ON u.work_order_id = w.id LEFT JOIN back b ON b.work_order_id = w.id
)
SELECT s.id, s.wo_no, s.lot_no, s.created_at, s.created_by, s.product_id, i.item_code AS product_code, i.item_name AS product_name,
       s.planned_kg, s.rework_kg, s.production_note, s.packing_note, s.target_date, s.remarks,
       s.completed_kg::numeric(14,3),
       (s.planned_kg - s.completed_kg)::numeric(14,3) AS pending_kg,
       s.adjustment_kg, s.adjustment_reason,
       (s.planned_kg - s.completed_kg - s.adjustment_kg)::numeric(14,3) AS final_pending_kg,
       s.status, s.end_reason, s.ended_at,
       s.rm_issued_kg::numeric(14,3), s.fg_issued_kg::numeric(14,3), s.washing_issued_kg::numeric(14,3),
       s.rejection_used_kg::numeric(14,3), s.other_issued_kg::numeric(14,3), s.issued_kg::numeric(14,3),
       s.washing_given_kg::numeric(14,3), s.scrap_added_kg::numeric(14,3), s.reusable_given_kg::numeric(14,3),
       s.other_given_kg::numeric(14,3),
       (s.washing_given_kg + s.scrap_added_kg + s.reusable_given_kg + s.other_given_kg)::numeric(14,3) AS given_kg,
       -- Issued against what came back: finished goods and everything given back.
       (s.issued_kg - s.completed_kg - s.washing_given_kg - s.scrap_added_kg - s.reusable_given_kg - s.other_given_kg)::numeric(14,3) AS difference_kg,
       round(100 * (s.issued_kg - s.completed_kg - s.washing_given_kg - s.scrap_added_kg - s.reusable_given_kg - s.other_given_kg)
             / nullif(s.issued_kg, 0), 2) AS difference_pct,
       round(s.issued_value, 2) AS issued_value,
       round((s.issued_kg - s.completed_kg - s.washing_given_kg - s.scrap_added_kg - s.reusable_given_kg - s.other_given_kg)
             * s.issued_value / nullif(s.issued_kg, 0), 2) AS difference_value
  FROM sums s JOIN items i ON i.id = s.product_id;
GRANT SELECT ON work_order_register TO rc_app, rc_report;

GRANT EXECUTE ON FUNCTION create_work_order, update_work_order, adjust_work_order, record_work_order_output TO rc_app;

-- migrate:down
-- Forward-only.
