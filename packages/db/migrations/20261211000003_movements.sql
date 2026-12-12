-- migrate:up

-- ------------------------------------------------------------------ packing
-- Kilograms are authoritative. Bags are carried alongside and never block a movement.

CREATE FUNCTION standard_packing(p_item_id bigint, p_kg numeric, OUT full_bags int, OUT loose_kg numeric, OUT bag_count int)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_pack numeric;
BEGIN
  PERFORM _check_kg(p_kg, 'Quantity', true);
  SELECT standard_pack_kg INTO v_pack FROM items WHERE id = p_item_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown item %', p_item_id USING ERRCODE = 'RC008'; END IF;
  full_bags := floor(p_kg / v_pack);
  loose_kg  := p_kg - full_bags * v_pack;
  bag_count := full_bags + (loose_kg > 0)::int;
END $$;

-- Fills in bags or loose weight the caller left out, and rejects impossible values.
CREATE FUNCTION _packing(p_item_id bigint, p_kg numeric, INOUT p_bags int, INOUT p_loose numeric)
LANGUAGE plpgsql STABLE AS $$
DECLARE
  s record;
BEGIN
  SELECT * INTO s FROM standard_packing(p_item_id, p_kg);
  IF p_loose IS NULL THEN
    p_loose := CASE WHEN p_bags IS NULL OR p_bags = s.bag_count THEN s.loose_kg ELSE 0 END;
  END IF;
  p_bags := coalesce(p_bags, s.bag_count);
  PERFORM _check_kg(p_loose, 'Loose kg', true);
  IF p_bags < 0 OR p_loose > p_kg OR (p_loose > 0 AND p_bags = 0) THEN
    RAISE EXCEPTION 'Impossible packing: % kg in % bags with % kg loose', p_kg, p_bags, p_loose USING ERRCODE = 'RC008';
  END IF;
END $$;

-- Bags left at a location after p_sign (+1 in, -1 out) of a movement.
-- When more loose weight leaves than the partial bag holds, a full bag is opened.
CREATE FUNCTION _bags_after(
  p_qty numeric, p_bags int, p_loose numeric, p_std_pack numeric,
  p_sign int, p_move_bags int, p_move_loose numeric,
  OUT bags int, OUT loose numeric)
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  v_full int := p_bags - (p_loose > 0)::int;
  v_pack numeric := CASE WHEN v_full > 0 THEN round((p_qty - p_loose) / v_full, 3) ELSE p_std_pack END;
BEGIN
  v_full := v_full + p_sign * (p_move_bags - (p_move_loose > 0)::int);
  loose  := p_loose + p_sign * p_move_loose;
  IF loose < 0 THEN
    loose := loose + v_pack;
    v_full := v_full - 1;
  ELSIF p_sign > 0 AND loose >= v_pack AND p_loose > 0 AND p_move_loose > 0 THEN
    loose := loose - v_pack;
    v_full := v_full + 1;
  END IF;
  loose := greatest(loose, 0);
  bags  := greatest(v_full, 0) + (loose > 0)::int;
END $$;

-- --------------------------------------------------------------------- lots

CREATE FUNCTION _create_lot(
  p_pool text, p_item_id bigint, p_origin text, p_cost_per_kg numeric, p_origin_date date,
  p_supplier_batch_no text DEFAULT NULL, p_work_order_id bigint DEFAULT NULL, p_lot_no text DEFAULT NULL
) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE
  v_lot_no text := p_lot_no;
  v_id bigint;
BEGIN
  IF p_cost_per_kg IS NULL OR p_cost_per_kg <> round(p_cost_per_kg, 4) THEN
    RAISE EXCEPTION 'Cost per kg needs at most 4 decimal places: got %', p_cost_per_kg USING ERRCODE = 'RC008';
  END IF;
  IF p_origin_date > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'Origin date % is in the future', p_origin_date USING ERRCODE = 'RC008';
  END IF;
  IF p_origin = 'purchased' THEN PERFORM _require_text(p_supplier_batch_no, 'Supplier batch no.'); END IF;
  IF p_origin = 'produced' THEN
    -- Everything that comes out of a work order carries that work order's lot number.
    SELECT lot_no INTO v_lot_no FROM work_orders WHERE id = p_work_order_id;
  ELSIF v_lot_no IS NULL THEN
    v_lot_no := allocate_lot_no('purchase');
  END IF;
  INSERT INTO stock_lots (lot_no, pool, item_id, origin, source_work_order_id, supplier_batch_no, cost_per_kg, origin_date)
  VALUES (v_lot_no, p_pool, p_item_id, p_origin, p_work_order_id, btrim(p_supplier_batch_no), p_cost_per_kg, p_origin_date)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- The same material in another pool: same number, cost, origin date and supplier batch.
CREATE FUNCTION _lot_in_pool(p_lot_id bigint, p_pool text) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE
  l stock_lots;
  v_id bigint;
BEGIN
  SELECT * INTO STRICT l FROM stock_lots WHERE id = p_lot_id;
  IF l.pool = p_pool THEN RETURN l.id; END IF;
  INSERT INTO stock_lots (lot_no, pool, item_id, origin, source_work_order_id, supplier_batch_no, cost_per_kg, origin_date, parent_lot_id)
  VALUES (l.lot_no, p_pool, l.item_id, l.origin, l.source_work_order_id, l.supplier_batch_no, l.cost_per_kg, l.origin_date, l.id)
  ON CONFLICT ON CONSTRAINT stock_lots_identity DO NOTHING;
  SELECT id INTO STRICT v_id FROM stock_lots
   WHERE lot_no = l.lot_no AND pool = p_pool AND item_id = l.item_id
     AND cost_per_kg = l.cost_per_kg AND origin_date = l.origin_date;
  RETURN v_id;
END $$;

-- Finds or opens the (empty) row for a lot at a sub-location.
CREATE FUNCTION _location_for(p_lot_id bigint, p_sub_location_id bigint) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE
  v_godown bigint;
  v_id bigint;
BEGIN
  SELECT s.godown_id INTO v_godown
    FROM sub_locations s JOIN godowns g ON g.id = s.godown_id
   WHERE s.id = p_sub_location_id AND s.is_active AND g.is_active
     FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sub-location % does not exist or is not active', p_sub_location_id USING ERRCODE = 'RC008';
  END IF;
  INSERT INTO stock_locations (lot_id, godown_id, sub_location_id) VALUES (p_lot_id, v_godown, p_sub_location_id)
  ON CONFLICT DO NOTHING;
  SELECT id INTO STRICT v_id FROM stock_locations
   WHERE lot_id = p_lot_id AND godown_id = v_godown AND sub_location_id = p_sub_location_id;
  RETURN v_id;
END $$;

-- ------------------------------------------------------------- the one writer
-- The only code that changes stock_locations.qty_kg. Everything else calls this.
-- Bag deltas are passed in only by corrections and reversals, which know the exact change.

CREATE FUNCTION _apply_movement(
  a actor, p_lot_id bigint, p_to_lot_id bigint,
  p_from_place text, p_to_place text, p_from_location_id bigint, p_to_location_id bigint,
  p_qty_kg numeric, p_bags int, p_loose_kg numeric,
  p_reason text, p_doc_type text, p_doc_ref text,
  p_reverses bigint DEFAULT NULL,
  p_from_bag_delta int DEFAULT NULL, p_from_loose_delta numeric DEFAULT NULL,
  p_to_bag_delta int DEFAULT NULL, p_to_loose_delta numeric DEFAULT NULL
) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE
  l stock_lots;
  v_pack numeric;
  r stock_locations;
  b record;
  v_qty numeric;
  v_bags int;
  v_loose numeric;
  fb int := 0; fl numeric := 0; tb int := 0; tl numeric := 0;
  v_id bigint;
BEGIN
  PERFORM _require_text(p_reason, 'Reason');
  PERFORM _check_kg(p_qty_kg, 'Quantity', p_doc_type = 'correction');
  IF p_reverses IS NULL AND NOT EXISTS (
    SELECT 1 FROM pool_routes WHERE from_place = p_from_place AND to_place = p_to_place AND doc_type = p_doc_type
  ) THEN
    RAISE EXCEPTION 'Refused: material cannot go from % to % as %',
      (SELECT name FROM places WHERE code = p_from_place), coalesce((SELECT name FROM places WHERE code = p_to_place), p_to_place), p_doc_type
      USING ERRCODE = 'RC002';
  END IF;

  SELECT * INTO STRICT l FROM stock_lots WHERE id = p_lot_id;
  SELECT standard_pack_kg INTO STRICT v_pack FROM items WHERE id = l.item_id;

  -- Lock both ends in a fixed order. A second caller waits here, then sees the new balance.
  PERFORM 1 FROM stock_locations WHERE id IN (p_from_location_id, p_to_location_id) ORDER BY id FOR UPDATE;

  IF p_from_location_id IS NOT NULL THEN
    SELECT * INTO STRICT r FROM stock_locations WHERE id = p_from_location_id;
    IF r.qty_kg < p_qty_kg THEN
      RAISE EXCEPTION 'Insufficient stock: available % kg, attempted % kg', r.qty_kg, p_qty_kg::numeric(14,3)
        USING ERRCODE = 'RC001';
    END IF;
    v_qty := r.qty_kg - p_qty_kg;
    IF p_from_bag_delta IS NULL THEN
      SELECT * INTO b FROM _bags_after(r.qty_kg, r.bag_count, r.loose_kg, v_pack, -1, p_bags, p_loose_kg);
      v_bags := b.bags; v_loose := b.loose;
    ELSE
      v_bags := r.bag_count + p_from_bag_delta; v_loose := r.loose_kg + p_from_loose_delta;
    END IF;
    v_bags  := CASE WHEN v_qty = 0 THEN 0 ELSE greatest(v_bags, 0) END;
    v_loose := least(greatest(v_loose, 0), v_qty);
    fb := v_bags - r.bag_count; fl := v_loose - r.loose_kg;
    UPDATE stock_locations SET qty_kg = v_qty, bag_count = v_bags, loose_kg = v_loose, last_movement_at = clock_timestamp()
     WHERE id = r.id;
  END IF;

  IF p_to_location_id IS NOT NULL THEN
    SELECT * INTO STRICT r FROM stock_locations WHERE id = p_to_location_id;
    v_qty := r.qty_kg + p_qty_kg;
    IF p_to_bag_delta IS NULL THEN
      SELECT * INTO b FROM _bags_after(r.qty_kg, r.bag_count, r.loose_kg, v_pack, 1, p_bags, p_loose_kg);
      v_bags := b.bags; v_loose := b.loose;
    ELSE
      v_bags := r.bag_count + p_to_bag_delta; v_loose := r.loose_kg + p_to_loose_delta;
    END IF;
    v_bags  := CASE WHEN v_qty = 0 THEN 0 ELSE greatest(v_bags, 0) END;
    v_loose := least(greatest(v_loose, 0), v_qty);
    tb := v_bags - r.bag_count; tl := v_loose - r.loose_kg;
    UPDATE stock_locations SET qty_kg = v_qty, bag_count = v_bags, loose_kg = v_loose, last_movement_at = clock_timestamp()
     WHERE id = r.id;
  END IF;

  INSERT INTO movements (
    item_id, lot_id, to_lot_id, from_location_id, to_location_id, from_place, to_place,
    qty_kg, bags, loose_kg, from_bag_delta, from_loose_delta, to_bag_delta, to_loose_delta,
    cost_per_kg, reason, doc_type, doc_ref, reverses_movement_id, user_id, position_id
  ) VALUES (
    l.item_id, l.id, nullif(p_to_lot_id, l.id), p_from_location_id, p_to_location_id, p_from_place, p_to_place,
    p_qty_kg, p_bags, p_loose_kg, fb, fl, tb, tl,
    l.cost_per_kg, btrim(p_reason), p_doc_type, p_doc_ref, p_reverses, a.user_id, a.position_id
  ) RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Material leaving a location: to another bay, another pool, or out of the godowns.
CREATE FUNCTION _move_out(
  a actor, p_from_location_id bigint, p_to_place text, p_to_sub_location_id bigint,
  p_qty_kg numeric, p_bags int, p_loose_kg numeric, p_reason text, p_doc_type text, p_doc_ref text
) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE
  src record;
  k record;
  v_to_lot bigint;
  v_to_loc bigint;
BEGIN
  SELECT s.id, s.lot_id, s.godown_id, l.pool, l.item_id INTO src
    FROM stock_locations s JOIN stock_lots l ON l.id = s.lot_id WHERE s.id = p_from_location_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stock location % does not exist', p_from_location_id USING ERRCODE = 'RC008';
  END IF;
  PERFORM _require_pool(a, src.pool);
  PERFORM _check_kg(p_qty_kg, 'Quantity');
  SELECT * INTO k FROM _packing(src.item_id, p_qty_kg, p_bags, p_loose_kg);

  IF NOT EXISTS (SELECT 1 FROM pool_routes WHERE from_place = src.pool AND to_place = p_to_place) THEN
    RAISE EXCEPTION 'Refused: material in % cannot go to %', (SELECT name FROM places WHERE code = src.pool),
      coalesce((SELECT name FROM places WHERE code = p_to_place), p_to_place) USING ERRCODE = 'RC002';
  END IF;

  IF (SELECT is_pool FROM places WHERE code = p_to_place) THEN
    IF p_to_sub_location_id IS NULL THEN
      RAISE EXCEPTION 'Say which sub-location the material goes to' USING ERRCODE = 'RC008';
    END IF;
    v_to_lot := _lot_in_pool(src.lot_id, p_to_place);
    v_to_loc := _location_for(v_to_lot, p_to_sub_location_id);
    IF v_to_loc = src.id THEN
      RAISE EXCEPTION 'The material is already there' USING ERRCODE = 'RC008';
    END IF;
    IF (SELECT godown_id FROM stock_locations WHERE id = v_to_loc) <> src.godown_id THEN
      RAISE EXCEPTION 'Use a transfer to move material between godowns' USING ERRCODE = 'RC002';
    END IF;
  ELSIF p_to_sub_location_id IS NOT NULL THEN
    RAISE EXCEPTION 'Material going to % has no sub-location', p_to_place USING ERRCODE = 'RC008';
  END IF;

  RETURN _apply_movement(a, src.lot_id, v_to_lot, src.pool, p_to_place, src.id, v_to_loc,
    p_qty_kg, k.p_bags, k.p_loose, p_reason, p_doc_type, p_doc_ref);
END $$;

-- Material entering the godowns from outside. Not granted: each entry route gets its own
-- document function (opening balance, goods inward, closure, customer return) in its phase.
CREATE FUNCTION _move_in(
  a actor, p_lot_id bigint, p_from_place text, p_to_sub_location_id bigint,
  p_qty_kg numeric, p_bags int, p_loose_kg numeric, p_reason text, p_doc_type text, p_doc_ref text
) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE
  l stock_lots;
  k record;
BEGIN
  SELECT * INTO STRICT l FROM stock_lots WHERE id = p_lot_id;
  PERFORM _check_kg(p_qty_kg, 'Quantity');
  SELECT * INTO k FROM _packing(l.item_id, p_qty_kg, p_bags, p_loose_kg);
  RETURN _apply_movement(a, l.id, NULL, p_from_place, l.pool, NULL, _location_for(l.id, p_to_sub_location_id),
    p_qty_kg, k.p_bags, k.p_loose, p_reason, p_doc_type, p_doc_ref);
END $$;

-- What the app may post directly: sale, dispatch, sample, purchase return, change of pool,
-- and moving between bays of one godown. Routes with their own document are refused.
CREATE FUNCTION post_movement(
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
  RETURN _move_out(_actor(), p_from_location_id, p_to_place, p_to_sub_location_id,
    p_qty_kg, p_bags, p_loose_kg, p_reason, p_doc_type, p_doc_ref);
END $$;

CREATE FUNCTION add_lot_tag(p_lot_id bigint, p_tag_type text, p_tag_value text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_pool text;
BEGIN
  PERFORM _require_head(a, 'Tagging a lot');
  SELECT pool INTO v_pool FROM stock_lots WHERE id = p_lot_id;
  IF (v_pool, p_tag_type) IS DISTINCT FROM ('WASHING', 'washing_category')
     AND (v_pool, p_tag_type) IS DISTINCT FROM ('REUSABLE', 'product') THEN
    RAISE EXCEPTION 'A % tag does not belong on this lot', p_tag_type USING ERRCODE = 'RC008';
  END IF;
  IF p_tag_type = 'washing_category'
     AND NOT EXISTS (SELECT 1 FROM washing_categories WHERE category_code = p_tag_value AND is_active) THEN
    RAISE EXCEPTION 'Unknown washing category %', p_tag_value USING ERRCODE = 'RC008';
  ELSIF p_tag_type = 'product' AND NOT EXISTS (SELECT 1 FROM items WHERE item_code = p_tag_value) THEN
    RAISE EXCEPTION 'Unknown product %', p_tag_value USING ERRCODE = 'RC008';
  END IF;
  INSERT INTO lot_tags (lot_id, tag_type, tag_value, added_by) VALUES (p_lot_id, p_tag_type, p_tag_value, a.user_id)
  ON CONFLICT DO NOTHING;
END $$;

-- Nightly job. A lot is non-moving when nothing was issued, sold, dispatched or sampled from it
-- for 8 months. Transfers and bay changes do not count (provisional: docs/decisions.md).
CREATE FUNCTION flag_non_moving() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_changed int;
BEGIN
  UPDATE stock_lots l SET non_moving_flag = x.idle
    FROM (
      SELECT l2.id, coalesce(
               (SELECT max(m.moved_at) FROM movements m
                 WHERE m.lot_id = l2.id AND m.to_place IN ('PRODUCTION', 'SALE', 'DISPATCH', 'SAMPLE')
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

GRANT EXECUTE ON FUNCTION standard_packing, post_movement, add_lot_tag, flag_non_moving TO rc_app;

-- migrate:down
-- Forward-only.
