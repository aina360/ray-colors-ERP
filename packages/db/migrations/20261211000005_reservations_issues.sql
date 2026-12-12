-- migrate:up

-- A claim, not a movement: nothing here ever touches stock_locations.
CREATE TABLE reservations (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  work_order_id  bigint NOT NULL REFERENCES work_orders,
  item_id        bigint NOT NULL REFERENCES items,
  pool           text NOT NULL REFERENCES places,
  lot_id         bigint REFERENCES stock_lots,        -- optional: pinned to a lot
  location_id    bigint REFERENCES stock_locations,   -- optional: pinned to a location of that lot
  reserved_kg    numeric(14,3) NOT NULL CHECK (reserved_kg > 0),
  consumed_kg    numeric(14,3) NOT NULL DEFAULT 0 CHECK (consumed_kg >= 0),
  released_kg    numeric(14,3) NOT NULL DEFAULT 0 CHECK (released_kg >= 0),
  open_kg        numeric(14,3) GENERATED ALWAYS AS (reserved_kg - consumed_kg - released_kg) STORED CHECK (open_kg >= 0),
  status         text GENERATED ALWAYS AS (
                   CASE WHEN released_kg > 0 THEN 'released'
                        WHEN consumed_kg = reserved_kg THEN 'consumed' ELSE 'open' END) STORED,
  entry_mode     text NOT NULL DEFAULT 'manual' CHECK (entry_mode IN ('manual', 'derived')),
  reserved_by    bigint NOT NULL REFERENCES app_users,
  reserved_at    timestamptz NOT NULL DEFAULT now(),
  released_by    bigint REFERENCES app_users,
  released_at    timestamptz,
  release_reason text,
  CHECK (location_id IS NULL OR lot_id IS NOT NULL),
  CHECK (released_kg = 0 OR (released_by IS NOT NULL AND release_reason IS NOT NULL AND btrim(release_reason) <> ''))
);
CALL _protect_table('reservations');
CREATE INDEX ON reservations (item_id, pool) WHERE open_kg > 0;
CREATE INDEX ON reservations (work_order_id);

CREATE TABLE material_issues (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  work_order_id   bigint NOT NULL REFERENCES work_orders,
  lot_id          bigint NOT NULL REFERENCES stock_lots,
  location_id     bigint NOT NULL REFERENCES stock_locations,
  kg_issued       numeric(14,3) NOT NULL CHECK (kg_issued > 0),
  bags_issued     int NOT NULL,
  loose_kg        numeric(14,3) NOT NULL,
  cost_per_kg     numeric(14,4) NOT NULL,
  override_reason text,
  movement_id     bigint NOT NULL UNIQUE REFERENCES movements,
  issued_by       bigint NOT NULL REFERENCES app_users,
  position_id     bigint NOT NULL REFERENCES positions,
  issued_at       timestamptz NOT NULL DEFAULT now()
);
CALL _protect_table('material_issues', true);
CREATE INDEX ON material_issues (work_order_id);

-- One issue can use up several reservations (a pinned one and an item-level one).
CREATE TABLE reservation_consumptions (
  issue_id       bigint NOT NULL REFERENCES material_issues,
  reservation_id bigint NOT NULL REFERENCES reservations,
  kg             numeric(14,3) NOT NULL CHECK (kg > 0),
  PRIMARY KEY (issue_id, reservation_id)
);
CALL _protect_table('reservation_consumptions', true);

CREATE TABLE reservation_overrides (
  id                      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reservation_id          bigint NOT NULL REFERENCES reservations,
  issue_id                bigint NOT NULL REFERENCES material_issues,
  issued_to_work_order_id bigint NOT NULL REFERENCES work_orders,
  kg                      numeric(14,3) NOT NULL CHECK (kg > 0),
  reason                  text NOT NULL CHECK (btrim(reason) <> ''),
  user_id                 bigint NOT NULL REFERENCES app_users,
  overridden_at           timestamptz NOT NULL DEFAULT now()
);
CALL _protect_table('reservation_overrides', true);

-- Claims on one item in one pool are handled one at a time.
CREATE FUNCTION _lock_claims(p_item_id bigint, p_pool text) RETURNS void
LANGUAGE sql AS $$ SELECT pg_advisory_xact_lock(hashtextextended('claims:' || p_item_id || ':' || p_pool, 0)); $$;

CREATE FUNCTION _open_work_order(p_work_order_id bigint) RETURNS work_orders
LANGUAGE plpgsql AS $$
DECLARE
  w work_orders;
BEGIN
  SELECT * INTO w FROM work_orders WHERE id = p_work_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Work order % does not exist', p_work_order_id USING ERRCODE = 'RC008'; END IF;
  IF w.status <> 'open' THEN RAISE EXCEPTION 'Work order % is %', w.wo_no, w.status USING ERRCODE = 'RC008'; END IF;
  RETURN w;
END $$;

CREATE FUNCTION create_work_order(p_product_id bigint, p_planned_kg numeric, p_target_date date DEFAULT NULL) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_id bigint;
BEGIN
  PERFORM _require_head(a, 'Creating a work order');
  PERFORM _check_kg(p_planned_kg, 'Planned quantity');
  INSERT INTO work_orders (wo_no, lot_no, product_id, planned_kg, target_date, created_by)
  VALUES (_next_doc_no('work_order'), allocate_lot_no(), p_product_id, p_planned_kg, p_target_date, a.user_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Reserving more than is in stock is allowed: free stock goes negative, which is the signal to buy.
CREATE FUNCTION reserve(
  p_work_order_id bigint, p_item_id bigint, p_kg numeric, p_pool text DEFAULT 'RM',
  p_lot_id bigint DEFAULT NULL, p_location_id bigint DEFAULT NULL, p_entry_mode text DEFAULT 'manual'
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_lot bigint := p_lot_id;
  v_id bigint;
BEGIN
  PERFORM _open_work_order(p_work_order_id);
  PERFORM _check_kg(p_kg, 'Reserved quantity');
  IF NOT EXISTS (SELECT 1 FROM pool_routes WHERE from_place = p_pool AND to_place = 'PRODUCTION') THEN
    RAISE EXCEPTION 'Refused: material in % cannot be reserved for production', p_pool USING ERRCODE = 'RC002';
  END IF;
  IF p_location_id IS NOT NULL THEN
    SELECT lot_id INTO v_lot FROM stock_locations WHERE id = p_location_id AND lot_id = coalesce(p_lot_id, lot_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'That location does not hold that lot' USING ERRCODE = 'RC008'; END IF;
  END IF;
  IF v_lot IS NOT NULL AND NOT EXISTS (SELECT 1 FROM stock_lots WHERE id = v_lot AND item_id = p_item_id AND pool = p_pool) THEN
    RAISE EXCEPTION 'That lot is not this item in the % pool', p_pool USING ERRCODE = 'RC008';
  END IF;
  PERFORM _lock_claims(p_item_id, p_pool);
  INSERT INTO reservations (work_order_id, item_id, pool, lot_id, location_id, reserved_kg, entry_mode, reserved_by)
  VALUES (p_work_order_id, p_item_id, p_pool, v_lot, p_location_id, p_kg, p_entry_mode, a.user_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Returns the kg released.
CREATE FUNCTION release_reservations(p_work_order_id bigint, p_reason text) RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_reason text := _require_text(p_reason, 'Reason');
  v_kg numeric;
BEGIN
  PERFORM 1 FROM work_orders WHERE id = p_work_order_id FOR UPDATE;
  SELECT coalesce(sum(open_kg), 0) INTO v_kg FROM reservations WHERE work_order_id = p_work_order_id;
  UPDATE reservations SET released_kg = open_kg, released_by = a.user_id, released_at = now(), release_reason = v_reason
   WHERE work_order_id = p_work_order_id AND open_kg > 0;
  RETURN v_kg;
END $$;

CREATE FUNCTION end_work_order(p_work_order_id bigint, p_status text, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_reason text := _require_text(p_reason, 'Reason');
BEGIN
  PERFORM _require_head(a, 'Closing or cancelling a work order');
  IF p_status IS NULL OR p_status NOT IN ('closed', 'cancelled') THEN
    RAISE EXCEPTION 'A work order ends as closed or cancelled' USING ERRCODE = 'RC008';
  END IF;
  PERFORM _open_work_order(p_work_order_id);
  PERFORM release_reservations(p_work_order_id, v_reason);
  UPDATE work_orders SET status = p_status, ended_by = a.user_id, ended_at = now(), end_reason = v_reason
   WHERE id = p_work_order_id;
END $$;

-- Issue from one location to one work order: movement, issue record, reservations and any
-- override, all or nothing.
--
-- If it eats into material reserved for another work order it fails with RC003, naming them.
-- Calling again with p_override_reason allows it and logs the override.
CREATE FUNCTION issue_material(
  p_work_order_id bigint, p_location_id bigint, p_kg numeric, p_bags int, p_loose_kg numeric,
  p_reason text, p_override_reason text DEFAULT NULL
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  w work_orders := _open_work_order(p_work_order_id);
  l record;
  m movements;
  r record;
  v_move bigint;
  v_issue bigint;
  v_left numeric := p_kg;
  v_take numeric;
  v_unclaimed_loc numeric;    -- part of this issue not covered by our own claim at each level
  v_unclaimed_lot numeric;
  v_short numeric;
  v_who text;
BEGIN
  SELECT lo.id, lo.item_id, lo.pool INTO l
    FROM stock_locations s JOIN stock_lots lo ON lo.id = s.lot_id WHERE s.id = p_location_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock location % does not exist', p_location_id USING ERRCODE = 'RC008'; END IF;

  PERFORM _lock_claims(l.item_id, l.pool);
  v_move := _move_out(a, p_location_id, 'PRODUCTION', NULL, p_kg, p_bags, p_loose_kg, p_reason, 'issue', w.wo_no);
  SELECT * INTO STRICT m FROM movements WHERE id = v_move;

  INSERT INTO material_issues (work_order_id, lot_id, location_id, kg_issued, bags_issued, loose_kg, cost_per_kg,
    override_reason, movement_id, issued_by, position_id)
  VALUES (w.id, m.lot_id, p_location_id, m.qty_kg, m.bags, m.loose_kg, m.cost_per_kg,
    nullif(btrim(p_override_reason), ''), m.id, a.user_id, a.position_id)
  RETURNING id INTO v_issue;

  -- Use up this work order's own claims, most specific first.
  v_unclaimed_loc := p_kg;
  v_unclaimed_lot := p_kg;
  FOR r IN
    SELECT * FROM reservations
     WHERE work_order_id = w.id AND item_id = l.item_id AND pool = l.pool AND open_kg > 0
       AND (location_id = p_location_id OR (location_id IS NULL AND lot_id = l.id) OR lot_id IS NULL)
     ORDER BY location_id NULLS LAST, lot_id NULLS LAST, id
  LOOP
    EXIT WHEN v_left = 0;
    v_take := least(v_left, r.open_kg);
    UPDATE reservations SET consumed_kg = consumed_kg + v_take WHERE id = r.id;
    INSERT INTO reservation_consumptions (issue_id, reservation_id, kg) VALUES (v_issue, r.id, v_take);
    v_left := v_left - v_take;
    IF r.location_id IS NOT NULL THEN v_unclaimed_loc := v_unclaimed_loc - v_take; END IF;
    IF r.lot_id IS NOT NULL THEN v_unclaimed_lot := v_unclaimed_lot - v_take; END IF;
  END LOOP;

  -- Does what is left still cover everyone else's claims on this location, lot and item?
  WITH others AS (
    SELECT * FROM reservations
     WHERE work_order_id <> w.id AND item_id = l.item_id AND pool = l.pool AND open_kg > 0
  ), short AS (
    SELECT least(v_unclaimed_loc,
        (SELECT coalesce(sum(open_kg), 0) FROM others WHERE location_id = p_location_id)
      - (SELECT qty_kg FROM stock_locations WHERE id = p_location_id)) AS kg
    UNION ALL
    SELECT least(v_unclaimed_lot,
        (SELECT coalesce(sum(open_kg), 0) FROM others WHERE lot_id = l.id)
      - (SELECT sum(qty_kg) FROM stock_locations WHERE lot_id = l.id))
    UNION ALL
    SELECT least(v_left,
        (SELECT coalesce(sum(open_kg), 0) FROM others)
      - (SELECT sum(s.qty_kg) FROM stock_locations s JOIN stock_lots x ON x.id = s.lot_id
          WHERE x.item_id = l.item_id AND x.pool = l.pool))
  )
  SELECT greatest(max(kg), 0) INTO v_short FROM short;

  IF v_short > 0 THEN
    IF nullif(btrim(p_override_reason), '') IS NULL THEN
      SELECT string_agg(format('%s (%s kg)', o.wo_no, rs.kg), ', ' ORDER BY o.wo_no) INTO v_who
        FROM (SELECT work_order_id, sum(open_kg) AS kg FROM reservations
               WHERE work_order_id <> w.id AND item_id = l.item_id AND pool = l.pool AND open_kg > 0
                 AND (lot_id IS NULL OR lot_id = l.id) AND (location_id IS NULL OR location_id = p_location_id)
               GROUP BY work_order_id) rs
        JOIN work_orders o ON o.id = rs.work_order_id;
      RAISE EXCEPTION '% kg of this is reserved for %. Give a reason to issue it anyway', v_short,
        coalesce(v_who, 'other work orders') USING ERRCODE = 'RC003';
    END IF;
    FOR r IN
      SELECT * FROM reservations
       WHERE work_order_id <> w.id AND item_id = l.item_id AND pool = l.pool AND open_kg > 0
       ORDER BY (location_id = p_location_id) DESC NULLS LAST, (lot_id = l.id) DESC NULLS LAST, reserved_at DESC, id DESC
    LOOP
      EXIT WHEN v_short <= 0;
      v_take := least(v_short, r.open_kg);
      INSERT INTO reservation_overrides (reservation_id, issue_id, issued_to_work_order_id, kg, reason, user_id)
      VALUES (r.id, v_issue, w.id, v_take, btrim(p_override_reason), a.user_id);
      v_short := v_short - v_take;
    END LOOP;
  END IF;
  RETURN v_issue;
END $$;

GRANT EXECUTE ON FUNCTION create_work_order, reserve, release_reservations, end_work_order, issue_material TO rc_app;

-- migrate:down
-- Forward-only.
