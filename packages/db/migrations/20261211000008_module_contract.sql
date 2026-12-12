-- migrate:up

-- How other modules connect to the store. The full guide is docs/modules.md.
--
-- Functions named store_* are the contract. Another module's database functions call them
-- inside their own transaction, so a work order closure or a dispatch is all or nothing.
-- They are not granted to rc_app: the app only ever calls a module's own public functions.
-- Functions starting with _ stay private to the store and may change.

-- ---------------------------------------------------------- document types
-- Each kind of document belongs to one module. When one of its movements is reversed, the
-- store calls on_reverse(movement_id, reason) first, in the same transaction, so the module
-- can put its own records right or refuse by raising an error.

CREATE TABLE doc_types (
  code       text PRIMARY KEY,
  module     text NOT NULL,
  on_reverse text
);
CALL _protect_table('doc_types');

INSERT INTO doc_types (code, module) VALUES
  ('opening', 'store'), ('goods_inward', 'store'), ('issue', 'store'), ('return', 'store'), ('transfer', 'store'),
  ('correction', 'store'), ('relocation', 'store'), ('reclassify', 'store'), ('purchase_return', 'store'),
  ('customer_return', 'store'), ('sale', 'store'), ('sample', 'store'),
  ('qc', 'qc'), ('closure', 'production'), ('dispatch', 'dispatch');

ALTER TABLE pool_routes ADD FOREIGN KEY (doc_type) REFERENCES doc_types;
ALTER TABLE movements   ADD FOREIGN KEY (doc_type) REFERENCES doc_types;

-- A module's migration may take over a route (set via), so this table is no longer insert-only.
-- The app still cannot write it and nothing can be deleted from it.
DROP TRIGGER no_update ON pool_routes;

-- ------------------------------------------------- reservations for anyone
-- A claim is held by a document: a work order today, a dispatch order later.

ALTER TABLE reservations
  ADD COLUMN holder_type text,
  ADD COLUMN holder_ref  text,
  ADD COLUMN needed_by   date,
  ALTER COLUMN work_order_id DROP NOT NULL;
UPDATE reservations r SET holder_type = 'work_order', holder_ref = w.wo_no FROM work_orders w WHERE w.id = r.work_order_id;
ALTER TABLE reservations
  ALTER COLUMN holder_type SET NOT NULL,
  ALTER COLUMN holder_ref SET NOT NULL,
  ADD CHECK (btrim(holder_type) <> '' AND btrim(holder_ref) <> ''),
  ADD CHECK ((holder_type = 'work_order') = (work_order_id IS NOT NULL));
CREATE INDEX ON reservations (holder_type, holder_ref);

-- What used a claim is now the movement itself, not only a material issue.
ALTER TABLE reservation_consumptions ADD COLUMN movement_id bigint REFERENCES movements;
ALTER TABLE reservation_consumptions DISABLE TRIGGER no_update;
UPDATE reservation_consumptions c SET movement_id = i.movement_id FROM material_issues i WHERE i.id = c.issue_id;
ALTER TABLE reservation_consumptions ENABLE TRIGGER no_update;
ALTER TABLE reservation_consumptions DROP CONSTRAINT reservation_consumptions_pkey, DROP COLUMN issue_id;
ALTER TABLE reservation_consumptions ADD PRIMARY KEY (movement_id, reservation_id);

ALTER TABLE reservation_overrides
  ADD COLUMN movement_id bigint REFERENCES movements,
  ADD COLUMN issued_to_type text,
  ADD COLUMN issued_to_ref text;
ALTER TABLE reservation_overrides DISABLE TRIGGER no_update;
UPDATE reservation_overrides o SET movement_id = i.movement_id, issued_to_type = 'work_order', issued_to_ref = w.wo_no
  FROM material_issues i JOIN work_orders w ON w.id = i.work_order_id WHERE i.id = o.issue_id;
ALTER TABLE reservation_overrides ENABLE TRIGGER no_update;
ALTER TABLE reservation_overrides
  ALTER COLUMN movement_id SET NOT NULL,
  ALTER COLUMN issued_to_type SET NOT NULL,
  ALTER COLUMN issued_to_ref SET NOT NULL,
  DROP COLUMN issue_id,
  DROP COLUMN issued_to_work_order_id;

-- After material has left for a holder: use up the holder's own claims, then make sure what is
-- left still covers everyone else's. Expects _lock_claims() to have been taken first.
CREATE FUNCTION _settle_claims(a actor, p_holder_type text, p_holder_ref text, p_movement_id bigint, p_override_reason text)
RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  m movements;
  r record;
  v_left numeric;             -- part of this movement not covered by our own claims, at each level
  v_unclaimed_loc numeric;
  v_unclaimed_lot numeric;
  v_take numeric;
  v_short numeric;
  v_who text;
BEGIN
  SELECT * INTO STRICT m FROM movements WHERE id = p_movement_id;
  v_left := m.qty_kg;
  v_unclaimed_loc := m.qty_kg;
  v_unclaimed_lot := m.qty_kg;

  -- Most specific claim first.
  FOR r IN
    SELECT * FROM reservations
     WHERE holder_type = p_holder_type AND holder_ref = p_holder_ref
       AND item_id = m.item_id AND pool = m.from_place AND open_kg > 0
       AND (location_id = m.from_location_id OR (location_id IS NULL AND lot_id = m.lot_id) OR lot_id IS NULL)
     ORDER BY location_id NULLS LAST, lot_id NULLS LAST, id
  LOOP
    EXIT WHEN v_left = 0;
    v_take := least(v_left, r.open_kg);
    UPDATE reservations SET consumed_kg = consumed_kg + v_take WHERE id = r.id;
    INSERT INTO reservation_consumptions (movement_id, reservation_id, kg) VALUES (m.id, r.id, v_take);
    v_left := v_left - v_take;
    IF r.location_id IS NOT NULL THEN v_unclaimed_loc := v_unclaimed_loc - v_take; END IF;
    IF r.lot_id IS NOT NULL THEN v_unclaimed_lot := v_unclaimed_lot - v_take; END IF;
  END LOOP;

  WITH others AS (
    SELECT * FROM reservations
     WHERE (holder_type, holder_ref) <> (p_holder_type, p_holder_ref)
       AND item_id = m.item_id AND pool = m.from_place AND open_kg > 0
  ), short AS (
    SELECT least(v_unclaimed_loc,
        (SELECT coalesce(sum(open_kg), 0) FROM others WHERE location_id = m.from_location_id)
      - (SELECT qty_kg FROM stock_locations WHERE id = m.from_location_id)) AS kg
    UNION ALL
    SELECT least(v_unclaimed_lot,
        (SELECT coalesce(sum(open_kg), 0) FROM others WHERE lot_id = m.lot_id)
      - (SELECT sum(qty_kg) FROM stock_locations WHERE lot_id = m.lot_id))
    UNION ALL
    SELECT least(v_left,
        (SELECT coalesce(sum(open_kg), 0) FROM others)
      - (SELECT sum(s.qty_kg) FROM stock_locations s JOIN stock_lots x ON x.id = s.lot_id
          WHERE x.item_id = m.item_id AND x.pool = m.from_place))
  )
  SELECT greatest(max(kg), 0) INTO v_short FROM short;
  IF v_short <= 0 THEN RETURN; END IF;

  IF nullif(btrim(p_override_reason), '') IS NULL THEN
    SELECT string_agg(format('%s (%s kg)', holder_ref, kg), ', ' ORDER BY holder_ref) INTO v_who
      FROM (SELECT holder_ref, sum(open_kg) AS kg FROM reservations
             WHERE (holder_type, holder_ref) <> (p_holder_type, p_holder_ref)
               AND item_id = m.item_id AND pool = m.from_place AND open_kg > 0
               AND (lot_id IS NULL OR lot_id = m.lot_id) AND (location_id IS NULL OR location_id = m.from_location_id)
             GROUP BY holder_type, holder_ref) x;
    RAISE EXCEPTION '% kg of this is reserved for %. Give a reason to issue it anyway', v_short, coalesce(v_who, 'others')
      USING ERRCODE = 'RC003';
  END IF;

  FOR r IN
    SELECT * FROM reservations
     WHERE (holder_type, holder_ref) <> (p_holder_type, p_holder_ref)
       AND item_id = m.item_id AND pool = m.from_place AND open_kg > 0
     ORDER BY (location_id = m.from_location_id) DESC NULLS LAST, (lot_id = m.lot_id) DESC NULLS LAST, reserved_at DESC, id DESC
  LOOP
    EXIT WHEN v_short <= 0;
    v_take := least(v_short, r.open_kg);
    INSERT INTO reservation_overrides (reservation_id, movement_id, issued_to_type, issued_to_ref, kg, reason, user_id)
    VALUES (r.id, m.id, p_holder_type, p_holder_ref, v_take, btrim(p_override_reason), a.user_id);
    v_short := v_short - v_take;
  END LOOP;
END $$;

-- ------------------------------------------------------------ the contract

-- New material: makes the lot and returns its id. Follow with store_move_in().
CREATE FUNCTION store_create_lot(
  p_pool text, p_item_id bigint, p_origin text, p_cost_per_kg numeric, p_origin_date date,
  p_supplier_batch_no text DEFAULT NULL, p_work_order_id bigint DEFAULT NULL
) RETURNS bigint
LANGUAGE sql AS $$
  SELECT _create_lot(p_pool, p_item_id, p_origin, p_cost_per_kg, p_origin_date, p_supplier_batch_no, p_work_order_id);
$$;

-- Material entering a bay from outside the godowns. Returns the movement id.
CREATE FUNCTION store_move_in(
  p_lot_id bigint, p_from_place text, p_sub_location_id bigint, p_kg numeric, p_bags int, p_loose_kg numeric,
  p_reason text, p_doc_type text, p_doc_ref text
) RETURNS bigint
LANGUAGE plpgsql AS $$
BEGIN
  RETURN _move_in(_actor(), p_lot_id, p_from_place, p_sub_location_id, p_kg, p_bags, p_loose_kg, p_reason, p_doc_type,
    _require_text(p_doc_ref, 'Document reference'));
END $$;

-- Material leaving a location, for another pool or out of the godowns. Returns the movement id.
-- Name the holder to use up its reservations and to protect everyone else's (RC003).
CREATE FUNCTION store_move_out(
  p_location_id bigint, p_to_place text, p_to_sub_location_id bigint, p_kg numeric, p_bags int, p_loose_kg numeric,
  p_reason text, p_doc_type text, p_doc_ref text,
  p_holder_type text DEFAULT NULL, p_holder_ref text DEFAULT NULL, p_override_reason text DEFAULT NULL
) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE
  a actor := _actor();
  l record;
  v_move bigint;
BEGIN
  PERFORM _require_text(p_doc_ref, 'Document reference');
  IF (p_holder_type IS NULL) <> (p_holder_ref IS NULL) THEN
    RAISE EXCEPTION 'A holder needs both a type and a reference' USING ERRCODE = 'RC008';
  END IF;
  IF p_holder_type IS NOT NULL THEN
    SELECT lo.item_id, lo.pool INTO l FROM stock_locations s JOIN stock_lots lo ON lo.id = s.lot_id WHERE s.id = p_location_id;
    PERFORM _lock_claims(l.item_id, l.pool);
  END IF;
  v_move := _move_out(a, p_location_id, p_to_place, p_to_sub_location_id, p_kg, p_bags, p_loose_kg, p_reason, p_doc_type, p_doc_ref);
  IF p_holder_type IS NOT NULL THEN
    PERFORM _settle_claims(a, p_holder_type, p_holder_ref, v_move, p_override_reason);
  END IF;
  RETURN v_move;
END $$;

-- A claim for any document. p_to_place is where the material will go, so that a pool which may
-- never go there cannot be reserved for it.
CREATE FUNCTION store_reserve(
  p_holder_type text, p_holder_ref text, p_to_place text, p_item_id bigint, p_pool text, p_kg numeric,
  p_lot_id bigint DEFAULT NULL, p_location_id bigint DEFAULT NULL, p_needed_by date DEFAULT NULL,
  p_entry_mode text DEFAULT 'manual', p_work_order_id bigint DEFAULT NULL
) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE
  a actor := _actor();
  v_lot bigint := p_lot_id;
  v_id bigint;
BEGIN
  PERFORM _check_kg(p_kg, 'Reserved quantity');
  IF NOT EXISTS (SELECT 1 FROM pool_routes WHERE from_place = p_pool AND to_place = p_to_place) THEN
    RAISE EXCEPTION 'Refused: material in % cannot be reserved for %', p_pool, lower(p_to_place) USING ERRCODE = 'RC002';
  END IF;
  IF p_location_id IS NOT NULL THEN
    SELECT lot_id INTO v_lot FROM stock_locations WHERE id = p_location_id AND lot_id = coalesce(p_lot_id, lot_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'That location does not hold that lot' USING ERRCODE = 'RC008'; END IF;
  END IF;
  IF v_lot IS NOT NULL AND NOT EXISTS (SELECT 1 FROM stock_lots WHERE id = v_lot AND item_id = p_item_id AND pool = p_pool) THEN
    RAISE EXCEPTION 'That lot is not this item in the % pool', p_pool USING ERRCODE = 'RC008';
  END IF;
  PERFORM _lock_claims(p_item_id, p_pool);
  INSERT INTO reservations (holder_type, holder_ref, work_order_id, item_id, pool, lot_id, location_id, reserved_kg, needed_by, entry_mode, reserved_by)
  VALUES (p_holder_type, p_holder_ref, p_work_order_id, p_item_id, p_pool, v_lot, p_location_id, p_kg, p_needed_by, p_entry_mode, a.user_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Releases everything a document still holds. Returns the kg released.
CREATE FUNCTION store_release(p_holder_type text, p_holder_ref text, p_reason text) RETURNS numeric
LANGUAGE plpgsql AS $$
DECLARE
  a actor := _actor();
  v_reason text := _require_text(p_reason, 'Reason');
  v_kg numeric;
BEGIN
  WITH done AS (
    UPDATE reservations SET released_kg = open_kg, released_by = a.user_id, released_at = now(), release_reason = v_reason
     WHERE holder_type = p_holder_type AND holder_ref = p_holder_ref AND open_kg > 0
    RETURNING released_kg
  ) SELECT coalesce(sum(released_kg), 0) INTO v_kg FROM done;
  RETURN v_kg;
END $$;

-- ----------------------------- the store's own functions, now on the contract

CREATE OR REPLACE FUNCTION reserve(
  p_work_order_id bigint, p_item_id bigint, p_kg numeric, p_pool text DEFAULT 'RM',
  p_lot_id bigint DEFAULT NULL, p_location_id bigint DEFAULT NULL, p_entry_mode text DEFAULT 'manual'
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  w work_orders := _open_work_order(p_work_order_id);
BEGIN
  RETURN store_reserve('work_order', w.wo_no, 'PRODUCTION', p_item_id, p_pool, p_kg, p_lot_id, p_location_id, NULL, p_entry_mode, w.id);
END $$;

CREATE OR REPLACE FUNCTION release_reservations(p_work_order_id bigint, p_reason text) RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_no text;
BEGIN
  SELECT wo_no INTO v_no FROM work_orders WHERE id = p_work_order_id FOR UPDATE;
  RETURN store_release('work_order', v_no, p_reason);
END $$;

CREATE OR REPLACE FUNCTION issue_material(
  p_work_order_id bigint, p_location_id bigint, p_kg numeric, p_bags int, p_loose_kg numeric,
  p_reason text, p_override_reason text DEFAULT NULL
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  w work_orders := _open_work_order(p_work_order_id);
  m movements;
  v_move bigint;
  v_issue bigint;
BEGIN
  v_move := store_move_out(p_location_id, 'PRODUCTION', NULL, p_kg, p_bags, p_loose_kg, p_reason, 'issue', w.wo_no,
    'work_order', w.wo_no, p_override_reason);
  SELECT * INTO STRICT m FROM movements WHERE id = v_move;
  INSERT INTO material_issues (work_order_id, lot_id, location_id, kg_issued, bags_issued, loose_kg, cost_per_kg,
    override_reason, movement_id, issued_by, position_id)
  VALUES (w.id, m.lot_id, p_location_id, m.qty_kg, m.bags, m.loose_kg, m.cost_per_kg,
    nullif(btrim(p_override_reason), ''), m.id, a.user_id, a.position_id)
  RETURNING id INTO v_issue;
  RETURN v_issue;
END $$;

CREATE OR REPLACE FUNCTION reverse_movement(p_movement_id bigint, p_reason text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_reason text := _require_text(p_reason, 'Reason');
  m movements;
  tl transfer_lines;
  v_other bigint;
  v_handler text;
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
  ELSIF m.doc_type = 'correction' THEN
    PERFORM 1 FROM audit_rounds r JOIN audit_items i ON i.round_id = r.id JOIN corrections c ON c.audit_item_id = i.id
      WHERE c.movement_id = m.id FOR UPDATE OF r;
    IF EXISTS (SELECT 1 FROM corrections c JOIN audit_items i ON i.id = c.audit_item_id JOIN audit_rounds r ON r.id = i.round_id
                WHERE c.movement_id = m.id AND r.status = 'cleared') THEN
      RAISE EXCEPTION 'That correction belongs to a cleared audit round' USING ERRCODE = 'RC008';
    END IF;
    PERFORM 1 FROM corrections WHERE movement_id = m.id FOR UPDATE;
  END IF;
  PERFORM 1 FROM movements WHERE id = m.id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM movements WHERE reverses_movement_id = m.id) THEN
    RAISE EXCEPTION 'Movement % has already been reversed', m.id USING ERRCODE = 'RC008';
  END IF;

  -- The module that owns the document goes first: it fixes its own records, or refuses.
  SELECT on_reverse INTO v_handler FROM doc_types WHERE code = m.doc_type;
  IF v_handler IS NOT NULL THEN
    EXECUTE format('SELECT %I($1, $2)', v_handler) USING m.id, v_reason;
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
  ELSIF m.doc_type = 'correction' THEN
    UPDATE corrections SET status = 'reversed' WHERE movement_id = m.id;
  END IF;

  -- Give back any reservation this movement used, whoever held it. If the holder has already
  -- let go of it, the returned part is released straight away.
  IF EXISTS (SELECT 1 FROM reservation_consumptions WHERE movement_id = m.id) THEN
    PERFORM _lock_claims(m.item_id, m.from_place);
    UPDATE reservations r SET consumed_kg = r.consumed_kg - x.kg,
        released_kg    = r.released_kg + CASE WHEN x.ended THEN x.kg ELSE 0 END,
        released_by    = CASE WHEN x.ended THEN coalesce(r.released_by, a.user_id) END,
        released_at    = CASE WHEN x.ended THEN coalesce(r.released_at, now()) END,
        release_reason = CASE WHEN x.ended THEN coalesce(r.release_reason, v_reason) END
      FROM (
        SELECT c.reservation_id, c.kg, r2.released_kg > 0 OR coalesce(w.status <> 'open', false) AS ended
          FROM reservation_consumptions c
          JOIN reservations r2 ON r2.id = c.reservation_id
          LEFT JOIN work_orders w ON w.id = r2.work_order_id
         WHERE c.movement_id = m.id
      ) x
     WHERE r.id = x.reservation_id;
  END IF;

  RETURN _reverse_one(a, m.id, v_reason);
END $$;

-- Same columns as before, plus who holds the claim.
CREATE OR REPLACE VIEW open_reservations AS
SELECT r.id AS reservation_id, r.item_id, r.pool, r.lot_id, r.location_id, r.reserved_kg, r.consumed_kg, r.open_kg,
       r.entry_mode, w.id AS work_order_id, w.wo_no, w.lot_no, w.product_id, p.item_name AS product_name,
       coalesce(w.target_date, r.needed_by) AS target_date,
       r.reserved_by, u.name AS reserved_by_name, r.reserved_at, r.holder_type, r.holder_ref
  FROM reservations r
  LEFT JOIN work_orders w ON w.id = r.work_order_id
  LEFT JOIN items p ON p.id = w.product_id
  JOIN app_users u ON u.id = r.reserved_by
 WHERE r.open_kg > 0;

-- migrate:down
-- Forward-only.
