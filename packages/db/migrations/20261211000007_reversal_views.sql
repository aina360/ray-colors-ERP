-- migrate:up

-- ---------------------------------------------------------------- reversal

-- Posts the exact opposite of one movement, bags included, linked to the original.
CREATE FUNCTION _reverse_one(a actor, p_movement_id bigint, p_reason text) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE
  m movements;
BEGIN
  SELECT * INTO STRICT m FROM movements WHERE id = p_movement_id;
  RETURN _apply_movement(a, coalesce(m.to_lot_id, m.lot_id), CASE WHEN m.to_lot_id IS NOT NULL THEN m.lot_id END,
    m.to_place, m.from_place, m.to_location_id, m.from_location_id,
    m.qty_kg, m.bags, m.loose_kg, p_reason, m.doc_type, m.doc_ref, m.id,
    p_from_bag_delta => -m.to_bag_delta,  p_from_loose_delta => -m.to_loose_delta,
    p_to_bag_delta   => -m.from_bag_delta, p_to_loose_delta  => -m.from_loose_delta);
END $$;

-- Undoes a movement and whatever document it belongs to: an issue gives its reservation back,
-- a receipt goes back in transit, a sent line returns to its source.
-- Refused if the material has since moved on; reverse the later movement first.
CREATE FUNCTION reverse_movement(p_movement_id bigint, p_reason text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_reason text := _require_text(p_reason, 'Reason');
  m movements;
  tl transfer_lines;
  v_other bigint;
  v_id bigint;
BEGIN
  PERFORM _require_head(a, 'Reversing a movement');
  SELECT * INTO m FROM movements WHERE id = p_movement_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Movement % does not exist', p_movement_id USING ERRCODE = 'RC008'; END IF;
  IF m.is_reversal THEN
    RAISE EXCEPTION 'Movement % is itself a reversal; post the correct movement instead', m.id USING ERRCODE = 'RC008';
  END IF;

  -- Lock the document first, then look: a second reversal waits here and is refused below.
  IF m.doc_type = 'transfer' THEN
    PERFORM 1 FROM transfers WHERE challan_no = m.doc_ref FOR UPDATE;
  ELSIF m.doc_type = 'issue' THEN
    PERFORM 1 FROM work_orders WHERE wo_no = m.doc_ref FOR UPDATE;
    PERFORM _lock_claims(m.item_id, m.from_place);
  ELSIF m.doc_type = 'correction' THEN
    PERFORM 1 FROM audit_rounds r JOIN audit_items i ON i.round_id = r.id JOIN corrections c ON c.audit_item_id = i.id
      WHERE c.movement_id = m.id FOR UPDATE OF r;
    IF EXISTS (SELECT 1 FROM corrections c JOIN audit_items i ON i.id = c.audit_item_id JOIN audit_rounds r ON r.id = i.round_id
                WHERE c.movement_id = m.id AND r.status = 'cleared') THEN
      RAISE EXCEPTION 'That correction belongs to a cleared audit round' USING ERRCODE = 'RC008';
    END IF;
    PERFORM 1 FROM corrections WHERE movement_id = m.id FOR UPDATE;
  ELSE
    PERFORM 1 FROM movements WHERE id = m.id FOR UPDATE;
  END IF;
  IF EXISTS (SELECT 1 FROM movements WHERE reverses_movement_id = m.id) THEN
    RAISE EXCEPTION 'Movement % has already been reversed', m.id USING ERRCODE = 'RC008';
  END IF;

  IF m.doc_type = 'transfer' THEN
    SELECT * INTO STRICT tl FROM transfer_lines
     WHERE m.id IN (send_movement_id, receive_movement_id, variance_movement_id);
    IF m.id = tl.send_movement_id THEN
      IF tl.status <> 'in_transit' THEN
        RAISE EXCEPTION 'This line has been received; reverse the receipt first' USING ERRCODE = 'RC008';
      END IF;
      UPDATE transfer_lines SET status = 'cancelled' WHERE id = tl.id;
    ELSE
      -- Receipt and shortfall were one act, so they are undone together.
      v_other := CASE WHEN m.id = tl.receive_movement_id THEN tl.variance_movement_id ELSE tl.receive_movement_id END;
      IF v_other IS NOT NULL THEN PERFORM _reverse_one(a, v_other, v_reason); END IF;
      UPDATE transfer_lines SET status = 'in_transit', received_kg = NULL, received_bags = NULL, received_loose_kg = NULL,
        variance_note = NULL, receive_movement_id = NULL, variance_movement_id = NULL WHERE id = tl.id;
    END IF;
    PERFORM _refresh_transfer_status(tl.transfer_id, a.user_id);

  ELSIF m.doc_type = 'issue' THEN
    -- If the work order has ended, the returned claim is released straight away.
    UPDATE reservations r SET consumed_kg = r.consumed_kg - c.kg,
        released_kg = r.released_kg + CASE WHEN w.status = 'open' THEN 0 ELSE c.kg END,
        released_by = CASE WHEN w.status = 'open' THEN r.released_by ELSE a.user_id END,
        released_at = CASE WHEN w.status = 'open' THEN r.released_at ELSE now() END,
        release_reason = CASE WHEN w.status = 'open' THEN r.release_reason ELSE coalesce(r.release_reason, v_reason) END
      FROM reservation_consumptions c JOIN material_issues i ON i.id = c.issue_id JOIN work_orders w ON w.id = i.work_order_id
     WHERE i.movement_id = m.id AND r.id = c.reservation_id;

  ELSIF m.doc_type = 'correction' THEN
    UPDATE corrections SET status = 'reversed' WHERE movement_id = m.id;
  END IF;

  v_id := _reverse_one(a, m.id, v_reason);
  RETURN v_id;
END $$;

GRANT EXECUTE ON FUNCTION reverse_movement TO rc_app;

-- ------------------------------------------------------------------- views

-- Every place stock sits, with its age. Age runs from origin date, so transfers never reset it.
CREATE VIEW stock_position AS
SELECT s.id AS location_id, l.id AS lot_id, l.lot_no, l.pool, l.item_id, i.item_code, i.item_name,
       s.godown_id, g.godown_name, s.sub_location_id, b.name AS sub_location_name,
       s.qty_kg, s.bag_count, s.loose_kg, l.cost_per_kg, l.supplier_batch_no, l.origin_date,
       (now() AT TIME ZONE 'Asia/Kolkata')::date - l.origin_date AS age_days,
       l.non_moving_flag, s.last_movement_at
  FROM stock_locations s
  JOIN stock_lots l ON l.id = s.lot_id
  JOIN items i ON i.id = l.item_id
  JOIN godowns g ON g.id = s.godown_id
  JOIN sub_locations b ON b.id = s.sub_location_id
 WHERE s.qty_kg > 0;

CREATE VIEW in_transit_stock AS
SELECT t.id AS transfer_id, t.challan_no, tl.id AS line_id, tl.lot_id, l.lot_no, l.pool, l.item_id,
       t.from_godown_id, t.to_godown_id, tl.sent_kg AS in_transit_kg, tl.sent_bags, tl.sent_loose_kg,
       t.sent_by, t.sent_at
  FROM transfer_lines tl
  JOIN transfers t ON t.id = tl.transfer_id
  JOIN stock_lots l ON l.id = tl.lot_id
 WHERE tl.status = 'in_transit';

-- Total, reserved and free for each item in each pool. Total is what sits in godowns;
-- in-transit is shown beside it, never inside it.
CREATE VIEW item_stock AS
SELECT item_id, pool, sum(total_kg) AS total_kg, sum(reserved_kg) AS reserved_kg,
       sum(total_kg) - sum(reserved_kg) AS free_kg, sum(in_transit_kg) AS in_transit_kg
  FROM (
    SELECT l.item_id, l.pool, s.qty_kg AS total_kg, 0::numeric AS reserved_kg, 0::numeric AS in_transit_kg
      FROM stock_locations s JOIN stock_lots l ON l.id = s.lot_id
    UNION ALL SELECT item_id, pool, 0, open_kg, 0 FROM reservations WHERE open_kg > 0
    UNION ALL SELECT item_id, pool, 0, 0, in_transit_kg FROM in_transit_stock
  ) x
 GROUP BY item_id, pool;

-- The drill-down behind "reserved".
CREATE VIEW open_reservations AS
SELECT r.id AS reservation_id, r.item_id, r.pool, r.lot_id, r.location_id, r.reserved_kg, r.consumed_kg, r.open_kg,
       r.entry_mode, w.id AS work_order_id, w.wo_no, w.lot_no, w.product_id, p.item_name AS product_name, w.target_date,
       r.reserved_by, u.name AS reserved_by_name, r.reserved_at
  FROM reservations r
  JOIN work_orders w ON w.id = r.work_order_id
  JOIN items p ON p.id = w.product_id
  JOIN app_users u ON u.id = r.reserved_by
 WHERE r.open_kg > 0;

-- Cumulative kg found and lost through corrections.
CREATE VIEW difference_register AS
SELECT l.item_id, l.pool, s.godown_id, c.raised_position_id, count(*) AS corrections,
       coalesce(sum(c.difference_kg) FILTER (WHERE c.difference_kg > 0), 0) AS found_kg,
       coalesce(-sum(c.difference_kg) FILTER (WHERE c.difference_kg < 0), 0) AS lost_kg,
       sum(c.difference_kg) AS net_kg
  FROM corrections c
  JOIN stock_locations s ON s.id = c.location_id
  JOIN stock_lots l ON l.id = s.lot_id
 WHERE c.status = 'posted'
 GROUP BY l.item_id, l.pool, s.godown_id, c.raised_position_id;

-- Self-check: rows appear here only if a balance does not equal its own movements.
-- Must always be empty. Run nightly and alert.
CREATE VIEW stock_mismatches AS
SELECT s.id AS location_id, s.qty_kg AS balance_kg, coalesce(x.kg, 0) AS movements_kg
  FROM stock_locations s
  LEFT JOIN (
    SELECT location_id, sum(kg) AS kg FROM (
      SELECT to_location_id AS location_id, qty_kg AS kg FROM movements WHERE to_location_id IS NOT NULL
      UNION ALL SELECT from_location_id, -qty_kg FROM movements WHERE from_location_id IS NOT NULL
    ) e GROUP BY location_id
  ) x ON x.location_id = s.id
 WHERE s.qty_kg <> coalesce(x.kg, 0);

GRANT SELECT ON stock_position, in_transit_stock, item_stock, open_reservations, difference_register, stock_mismatches
  TO rc_app, rc_report;

-- migrate:down
-- Forward-only.
