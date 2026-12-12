-- migrate:up

CREATE TABLE transfers (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  challan_no     text NOT NULL UNIQUE,
  challan_date   date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  from_godown_id bigint NOT NULL REFERENCES godowns,
  to_godown_id   bigint NOT NULL REFERENCES godowns,
  vehicle_no     text,
  status         text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'received', 'cancelled')),
  sent_by        bigint NOT NULL REFERENCES app_users,
  sent_at        timestamptz NOT NULL DEFAULT now(),
  received_by    bigint REFERENCES app_users,
  received_at    timestamptz,
  CHECK (from_godown_id <> to_godown_id)
);
CALL _protect_table('transfers');
CREATE INDEX ON transfers (sent_at) WHERE status = 'sent';

-- Between send and receive the quantity belongs to the line, not to any godown.
CREATE TABLE transfer_lines (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transfer_id          bigint NOT NULL REFERENCES transfers,
  lot_id               bigint NOT NULL REFERENCES stock_lots,
  source_location_id   bigint NOT NULL REFERENCES stock_locations,
  dest_sub_location_id bigint NOT NULL REFERENCES sub_locations,
  sent_kg              numeric(14,3) NOT NULL CHECK (sent_kg > 0),
  sent_bags            int NOT NULL,
  sent_loose_kg        numeric(14,3) NOT NULL,
  received_kg          numeric(14,3) CHECK (received_kg BETWEEN 0 AND sent_kg),
  received_bags        int,
  received_loose_kg    numeric(14,3),
  variance_kg          numeric(14,3) GENERATED ALWAYS AS (sent_kg - received_kg) STORED,
  variance_note        text,
  status               text NOT NULL DEFAULT 'in_transit' CHECK (status IN ('in_transit', 'received', 'cancelled')),
  send_movement_id     bigint NOT NULL REFERENCES movements,
  receive_movement_id  bigint REFERENCES movements,
  variance_movement_id bigint REFERENCES movements,
  CHECK ((status = 'received') = (received_kg IS NOT NULL))
);
CALL _protect_table('transfer_lines');
CREATE INDEX ON transfer_lines (transfer_id);
CREATE INDEX ON transfer_lines (lot_id) WHERE status = 'in_transit';

-- p_lines: [{"location_id", "dest_sub_location_id", "kg", "bags", "loose_kg"}, ...]
CREATE FUNCTION send_transfer(p_from_godown_id bigint, p_to_godown_id bigint, p_vehicle_no text, p_lines jsonb, p_reason text)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_transfer bigint;
  v_no text;
  v_move bigint;
  ln record;
  m movements;
BEGIN
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'A transfer needs at least one line' USING ERRCODE = 'RC008';
  END IF;
  IF p_from_godown_id = p_to_godown_id THEN
    RAISE EXCEPTION 'A transfer goes between two different godowns' USING ERRCODE = 'RC008';
  END IF;
  v_no := _next_doc_no('challan');
  INSERT INTO transfers (challan_no, from_godown_id, to_godown_id, vehicle_no, sent_by)
  VALUES (v_no, p_from_godown_id, p_to_godown_id, p_vehicle_no, a.user_id) RETURNING id INTO v_transfer;

  -- Locations are taken in id order so two transfers cannot wait on each other.
  FOR ln IN
    SELECT * FROM jsonb_to_recordset(p_lines)
      AS x(location_id bigint, dest_sub_location_id bigint, kg numeric, bags int, loose_kg numeric)
     ORDER BY location_id
  LOOP
    IF NOT EXISTS (SELECT 1 FROM stock_locations WHERE id = ln.location_id AND godown_id = p_from_godown_id) THEN
      RAISE EXCEPTION 'Location % is not in the sending godown', ln.location_id USING ERRCODE = 'RC008';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM sub_locations WHERE id = ln.dest_sub_location_id AND godown_id = p_to_godown_id AND is_active) THEN
      RAISE EXCEPTION 'Sub-location % is not an active one in the receiving godown', ln.dest_sub_location_id USING ERRCODE = 'RC008';
    END IF;
    v_move := _move_out(a, ln.location_id, 'TRANSIT', NULL, ln.kg, ln.bags, ln.loose_kg, p_reason, 'transfer', v_no);
    SELECT * INTO STRICT m FROM movements WHERE id = v_move;
    INSERT INTO transfer_lines (transfer_id, lot_id, source_location_id, dest_sub_location_id, sent_kg, sent_bags, sent_loose_kg, send_movement_id)
    VALUES (v_transfer, m.lot_id, ln.location_id, ln.dest_sub_location_id, m.qty_kg, m.bags, m.loose_kg, v_move);
  END LOOP;
  RETURN v_transfer;
END $$;

CREATE FUNCTION _refresh_transfer_status(p_transfer_id bigint, p_user_id bigint) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_open boolean;
  v_received boolean;
BEGIN
  SELECT bool_or(status = 'in_transit'), bool_or(status = 'received') INTO v_open, v_received
    FROM transfer_lines WHERE transfer_id = p_transfer_id;
  UPDATE transfers SET
    status      = CASE WHEN v_open THEN 'sent' WHEN v_received THEN 'received' ELSE 'cancelled' END,
    received_by = CASE WHEN v_open OR NOT v_received THEN NULL ELSE p_user_id END,
    received_at = CASE WHEN v_open OR NOT v_received THEN NULL ELSE now() END
   WHERE id = p_transfer_id;
END $$;

-- p_lines: [{"line_id", "kg", "bags", "loose_kg", "dest_sub_location_id"?, "note"?}, ...]
-- Lines may be received in more than one visit. A shortfall needs a note and is posted as its
-- own movement, so transit empties completely. An excess is refused: receive what was sent,
-- then raise a correction, because extra stock needs a head's approval.
CREATE FUNCTION receive_transfer(p_transfer_id bigint, p_lines jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  t transfers;
  tl transfer_lines;
  l stock_lots;
  ln record;
  k record;
  v_sub bigint;
  v_receive bigint;
  v_variance bigint;
BEGIN
  SELECT * INTO t FROM transfers WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND OR t.status <> 'sent' THEN
    RAISE EXCEPTION 'Transfer % is not waiting to be received', p_transfer_id USING ERRCODE = 'RC008';
  END IF;
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'Enter what was received on at least one line' USING ERRCODE = 'RC008';
  END IF;

  FOR ln IN
    SELECT * FROM jsonb_to_recordset(p_lines)
      AS x(line_id bigint, kg numeric, bags int, loose_kg numeric, dest_sub_location_id bigint, note text)
     ORDER BY line_id
  LOOP
    SELECT * INTO tl FROM transfer_lines WHERE id = ln.line_id AND transfer_id = t.id;
    IF NOT FOUND OR tl.status <> 'in_transit' THEN
      RAISE EXCEPTION 'Line % is not in transit on challan %', ln.line_id, t.challan_no USING ERRCODE = 'RC008';
    END IF;
    SELECT * INTO STRICT l FROM stock_lots WHERE id = tl.lot_id;
    PERFORM _require_pool(a, l.pool);
    PERFORM _check_kg(ln.kg, 'Received quantity', true);
    IF ln.kg > tl.sent_kg THEN
      RAISE EXCEPTION 'Received % kg is more than the % kg sent. Receive % kg, then raise a correction for the rest',
        ln.kg, tl.sent_kg, tl.sent_kg USING ERRCODE = 'RC008';
    END IF;
    IF ln.kg < tl.sent_kg THEN PERFORM _require_text(ln.note, 'A note explaining the shortfall'); END IF;
    v_sub := coalesce(ln.dest_sub_location_id, tl.dest_sub_location_id);
    IF NOT EXISTS (SELECT 1 FROM sub_locations WHERE id = v_sub AND godown_id = t.to_godown_id) THEN
      RAISE EXCEPTION 'Sub-location % is not in the receiving godown', v_sub USING ERRCODE = 'RC008';
    END IF;
    SELECT * INTO k FROM _packing(l.item_id, ln.kg, ln.bags, ln.loose_kg);

    v_receive := NULL;
    v_variance := NULL;
    IF ln.kg > 0 THEN
      v_receive := _apply_movement(a, l.id, NULL, 'TRANSIT', l.pool, NULL, _location_for(l.id, v_sub),
        ln.kg, k.p_bags, k.p_loose, coalesce(nullif(btrim(ln.note), ''), 'Transfer received'), 'transfer', t.challan_no);
    END IF;
    IF ln.kg < tl.sent_kg THEN
      v_variance := _apply_movement(a, l.id, NULL, 'TRANSIT', 'ADJUSTMENT', NULL, NULL,
        tl.sent_kg - ln.kg, 0, 0, ln.note, 'transfer', t.challan_no);
    END IF;
    UPDATE transfer_lines SET status = 'received', received_kg = ln.kg, received_bags = k.p_bags, received_loose_kg = k.p_loose,
      dest_sub_location_id = v_sub, variance_note = btrim(ln.note), receive_movement_id = v_receive, variance_movement_id = v_variance
     WHERE id = tl.id;
  END LOOP;
  PERFORM _refresh_transfer_status(t.id, a.user_id);
END $$;

GRANT EXECUTE ON FUNCTION send_transfer, receive_transfer TO rc_app;

-- migrate:down
-- Forward-only.
