-- migrate:up
-- What Ray Colors' own sheet ("Ray Operations") does that the Store module did not yet do
-- (docs/excel-store-comparison.md):
--   1. a minimum level and reorder quantity per item, and a Reorder alert
--   2. customer returns received into Rejection, keeping the lot number they went out with
--   3. material sent for a trial, R&D or sample run without a work order
--   4. a reference (invoice, DC, trial no.) on every movement that sends stock out of the company

-- ------------------------------------------------------------ 1. reorder

ALTER TABLE items
  ADD COLUMN min_level_kg numeric(14,3) NOT NULL DEFAULT 0 CHECK (min_level_kg >= 0 AND min_level_kg <> 'NaN'),
  ADD COLUMN reorder_kg   numeric(14,3) NOT NULL DEFAULT 0 CHECK (reorder_kg >= 0 AND reorder_kg <> 'NaN');

-- Free stock is counted in the pool an item is used from: RM (and packing) in RM, chips in Chips,
-- finished goods in FG. Material still in Quarantine is shown beside it but does not count:
-- it cannot be used until QC clears it.
CREATE VIEW item_reorder AS
SELECT i.id AS item_id, i.item_code, i.item_name, i.item_type, i.min_level_kg, i.reorder_kg,
       coalesce(s.free_kg, 0)::numeric(14,3) AS free_kg,
       coalesce(q.total_kg, 0)::numeric(14,3) AS awaiting_qc_kg,
       (coalesce(s.free_kg, 0) < i.min_level_kg) AS needs_reorder
  FROM items i
  LEFT JOIN item_stock s ON s.item_id = i.id
        AND s.pool = CASE i.item_type WHEN 'FG' THEN 'FG' WHEN 'CHIP' THEN 'CHIPS' ELSE 'RM' END
  LEFT JOIN item_stock q ON q.item_id = i.id AND q.pool = 'QUARANTINE'
 WHERE i.is_active AND i.min_level_kg > 0;
GRANT SELECT ON item_reorder TO rc_app, rc_report;

-- ------------------------------------------------------ 2. customer returns

INSERT INTO doc_counters (series, prefix) VALUES ('customer_return', 'CR-');

CREATE TABLE customer_returns (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  return_no       text NOT NULL UNIQUE,
  return_date     date NOT NULL,
  party           text NOT NULL CHECK (btrim(party) <> ''),
  item_id         bigint NOT NULL REFERENCES items,
  from_lot_no     text NOT NULL CHECK (btrim(from_lot_no) <> ''),
  kg              numeric(14,3) NOT NULL CHECK (kg > 0),
  reason          text NOT NULL CHECK (btrim(reason) <> ''),
  instructions    text,
  lot_id          bigint NOT NULL REFERENCES stock_lots,
  movement_id     bigint NOT NULL UNIQUE REFERENCES movements,
  received_by     bigint NOT NULL REFERENCES app_users,
  received_at     timestamptz NOT NULL DEFAULT now(),
  is_reversed     boolean NOT NULL DEFAULT false
);
CALL _protect_table('customer_returns');
CREATE INDEX ON customer_returns (from_lot_no);

-- The returned material keeps the lot number it was sold under, as Ray Colors does today, and
-- points back to that lot so Trace shows it. It carries that lot's cost. A lot from before the
-- ERP is not on record, so its cost per kg must then be given.
CREATE FUNCTION receive_customer_return(
  p_party text, p_item_id bigint, p_from_lot_no text, p_kg numeric, p_bags int, p_loose_kg numeric,
  p_sub_location_id bigint, p_reason text, p_instructions text DEFAULT NULL, p_cost_per_kg numeric DEFAULT NULL
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_date date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_lot_no text := btrim(p_from_lot_no);
  v_parent stock_lots;
  v_cost numeric;
  v_lot bigint;
  v_no text;
  v_move bigint;
  v_id bigint;
BEGIN
  PERFORM _require_pool(a, 'REJECTION');
  PERFORM _require_text(p_party, 'Party');
  PERFORM _require_text(v_lot_no, 'The lot number it went out with');
  PERFORM _require_text(p_reason, 'Reason for rejection');
  IF NOT EXISTS (SELECT 1 FROM items WHERE id = p_item_id AND is_active) THEN
    RAISE EXCEPTION 'Choose the product that came back' USING ERRCODE = 'RC008';
  END IF;

  SELECT * INTO v_parent FROM stock_lots
   WHERE lot_no = v_lot_no AND item_id = p_item_id
   ORDER BY (pool = 'FG') DESC, id LIMIT 1;
  v_cost := coalesce(v_parent.cost_per_kg, p_cost_per_kg);
  IF v_cost IS NULL OR v_cost < 0 THEN
    RAISE EXCEPTION 'Lot % of this product is not on record. Enter its cost per kg', v_lot_no USING ERRCODE = 'RC008';
  END IF;
  IF v_cost <> round(v_cost, 4) THEN
    RAISE EXCEPTION 'Cost per kg needs at most 4 decimal places' USING ERRCODE = 'RC008';
  END IF;

  -- A second return of the same lot on the same day joins the first.
  SELECT id INTO v_lot FROM stock_lots
   WHERE lot_no = v_lot_no AND pool = 'REJECTION' AND item_id = p_item_id AND cost_per_kg = v_cost AND origin_date = v_date;
  IF v_lot IS NULL THEN
    INSERT INTO stock_lots (lot_no, pool, item_id, origin, cost_per_kg, origin_date, parent_lot_id)
    VALUES (v_lot_no, 'REJECTION', p_item_id, 'customer_return', v_cost, v_date, v_parent.id)
    RETURNING id INTO v_lot;
  END IF;

  v_no := _next_doc_no('customer_return');
  v_move := _move_in(a, v_lot, 'CUSTOMER', p_sub_location_id, p_kg, p_bags, p_loose_kg,
    'Returned by ' || btrim(p_party) || ': ' || btrim(p_reason), 'customer_return', v_no);
  INSERT INTO customer_returns (return_no, return_date, party, item_id, from_lot_no, kg, reason, instructions, lot_id, movement_id, received_by)
  VALUES (v_no, v_date, btrim(p_party), p_item_id, v_lot_no, (SELECT qty_kg FROM movements WHERE id = v_move),
          btrim(p_reason), nullif(btrim(p_instructions), ''), v_lot, v_move, a.user_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE FUNCTION _customer_return_on_reverse(p_movement_id bigint, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE customer_returns SET is_reversed = true WHERE movement_id = p_movement_id;
END $$;
UPDATE doc_types SET on_reverse = '_customer_return_on_reverse' WHERE code = 'customer_return';

-- --------------------------------------------------- 3. trials and R&D runs

INSERT INTO doc_types (code, module) VALUES ('trial', 'store');
INSERT INTO places (code, name, is_pool, sort_order) VALUES ('TRIAL', 'Trial / R&D', false, 19);
INSERT INTO pool_routes (from_place, to_place, doc_type, via) VALUES
  ('RM',        'TRIAL', 'trial', NULL),
  ('CHIPS',     'TRIAL', 'trial', NULL),
  ('WASHING',   'TRIAL', 'trial', NULL),
  ('REUSABLE',  'TRIAL', 'trial', NULL),
  ('OFF_BATCH', 'TRIAL', 'trial', NULL),
  ('REJECTION', 'TRIAL', 'trial', NULL),
  ('FG',        'TRIAL', 'trial', NULL);

-- Material used in a trial has moved, so it no longer counts as non-moving.
CREATE OR REPLACE FUNCTION flag_non_moving() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_changed int;
BEGIN
  UPDATE stock_lots l SET non_moving_flag = x.idle
    FROM (
      SELECT l2.id, coalesce(
               (SELECT max(m.moved_at) FROM movements m
                 WHERE m.lot_id = l2.id AND m.to_place IN ('PRODUCTION', 'SALE', 'DISPATCH', 'SAMPLE', 'TRIAL')
                   AND NOT m.is_reversal
                   AND NOT EXISTS (SELECT 1 FROM movements u WHERE u.reverses_movement_id = m.id)),
               l2.origin_date::timestamp AT TIME ZONE 'Asia/Kolkata') < now() - interval '8 months'
             AND EXISTS (SELECT 1 FROM stock_locations s WHERE s.lot_id = l2.id AND s.qty_kg > 0) AS idle
        FROM stock_lots l2
    ) x
   WHERE x.id = l.id AND l.non_moving_flag <> x.idle;
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  RETURN v_changed;
END $$;

-- ------------------------------------- 4. a reference on what leaves the company
-- Dispatch, samples and trials need one. A scrap or off-batch sale may still go without (the build guide's rule 8).

CREATE OR REPLACE FUNCTION post_movement(
  p_from_location_id bigint, p_to_place text, p_qty_kg numeric, p_bags int, p_loose_kg numeric,
  p_reason text, p_doc_type text, p_doc_ref text DEFAULT NULL, p_to_sub_location_id bigint DEFAULT NULL
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_via text;
BEGIN
  SELECT r.via INTO v_via
    FROM stock_locations s JOIN stock_lots l ON l.id = s.lot_id
    JOIN pool_routes r ON r.from_place = l.pool AND r.to_place = p_to_place AND r.doc_type = p_doc_type
   WHERE s.id = p_from_location_id;
  IF v_via IS NOT NULL THEN
    RAISE EXCEPTION 'Refused: this movement is posted only through %', v_via USING ERRCODE = 'RC002';
  END IF;
  IF FOUND AND p_doc_type IN ('dispatch', 'sample', 'trial') AND coalesce(btrim(p_doc_ref), '') = '' THEN
    RAISE EXCEPTION '%', CASE p_doc_type WHEN 'trial' THEN 'Enter the trial or R&D reference'
                             ELSE 'Enter the invoice or DC number' END USING ERRCODE = 'RC008';
  END IF;
  RETURN _move_out(_actor(), p_from_location_id, p_to_place, p_to_sub_location_id,
    p_qty_kg, p_bags, p_loose_kg, p_reason, p_doc_type, nullif(btrim(p_doc_ref), ''));
END $$;

-- ----------------------------------------------------------------- alerts

CREATE OR REPLACE VIEW store_alerts AS
SELECT 'transfer_late' AS kind, t.challan_no AS ref,
       'Sent to ' || g.godown_name || ' more than 24 hours ago and not received' AS message, t.sent_at AS since
  FROM transfers t JOIN godowns g ON g.id = t.to_godown_id
 WHERE t.status = 'sent' AND t.sent_at < now() - interval '24 hours'
UNION ALL
SELECT 'correction_waiting', c.correction_no,
       CASE c.status WHEN 'pending' THEN 'Waiting for a head to approve' ELSE 'Waiting for Management to approve' END, c.raised_at
  FROM corrections c WHERE c.status IN ('pending', 'head_approved')
UNION ALL
SELECT 'balance_wrong', 'Location ' || location_id, 'Balance does not match its movements. Stop and call support', now()
  FROM stock_mismatches
UNION ALL
SELECT 'reorder', r.item_code,
       r.item_name || ': ' || trim_scale(r.free_kg) || ' kg free, below the minimum of ' || trim_scale(r.min_level_kg) || ' kg'
       || CASE WHEN r.reorder_kg > 0 THEN '. Reorder ' || trim_scale(r.reorder_kg) || ' kg' ELSE '' END
       || CASE WHEN r.awaiting_qc_kg > 0 THEN ' (' || trim_scale(r.awaiting_qc_kg) || ' kg waiting for QC)' ELSE '' END,
       now()
  FROM item_reorder r WHERE r.needs_reorder;

GRANT EXECUTE ON FUNCTION receive_customer_return TO rc_app;

-- migrate:down
-- Forward-only.
