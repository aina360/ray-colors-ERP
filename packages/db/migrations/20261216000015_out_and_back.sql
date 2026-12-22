-- migrate:up
-- Material that leaves the godowns and is expected back, from Ray Colors' dispatch design:
--   job work    sent to a job worker for a process and received back against the same outward.
--               Goods sent and received are what the ITC-04 return lists.
--   returnable  drums, pallets, material sent for testing, with a date it should be back by.
-- While away it is still Ray Colors' stock. It sits in "Out to come back" (AWAY), the way material
-- on a truck sits in "In transit": counted in totals and value, but in no godown.
-- What comes back returns to the same lot and pool, at the same cost. Process loss is posted on its own.

-- ----------------------------------------------------------------- places

INSERT INTO places (code, name, is_pool, sort_order) VALUES ('AWAY', 'Out to come back', false, 20);
INSERT INTO doc_types (code, module) VALUES ('outward', 'store');
INSERT INTO doc_counters (series, prefix) VALUES ('outward', 'OUT-');

-- Any usable pool may go out and come back; Quarantine may not, as it is not Ray Colors' to use yet.
-- Only send_outward() and receive_outward() post these, so the Move screen does not offer them.
INSERT INTO pool_routes (from_place, to_place, doc_type, via)
SELECT code, 'AWAY', 'outward', 'Store → Out and back' FROM places WHERE is_pool AND code <> 'QUARANTINE'
UNION ALL
SELECT 'AWAY', code, 'outward', 'Store → Out and back' FROM places WHERE is_pool AND code <> 'QUARANTINE'
UNION ALL
SELECT 'AWAY', 'ADJUSTMENT', 'outward', 'Store → Out and back';

-- ------------------------------------------------------------ job workers
-- ITC-04 needs each job worker's GSTIN and state, so they are kept once here.

CREATE TABLE job_workers (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name      text NOT NULL UNIQUE CHECK (btrim(name) <> ''),
  gstin     text CHECK (gstin ~ '^[0-9]{2}[0-9A-Z]{13}$'),
  state     text NOT NULL CHECK (btrim(state) <> ''),
  address   text,
  is_active boolean NOT NULL DEFAULT true
);
CALL _protect_table('job_workers');
CREATE TRIGGER guard BEFORE INSERT OR UPDATE ON job_workers FOR EACH ROW EXECUTE FUNCTION _guard_master('head');
GRANT INSERT, UPDATE ON job_workers TO rc_app;

CREATE OR REPLACE FUNCTION _guard_master() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_what text := 'Changing ' || CASE TG_TABLE_NAME WHEN 'app_users' THEN 'people' WHEN 'sub_locations' THEN 'bays'
    WHEN 'washing_categories' THEN 'washing categories' WHEN 'job_workers' THEN 'job workers' ELSE TG_TABLE_NAME END;
BEGIN
  IF session_user = 'rc_owner' THEN RETURN NEW; END IF;   -- seeds and migrations
  IF TG_ARGV[0] = 'management' THEN
    PERFORM _require_management(_actor(), v_what);
  ELSE
    PERFORM _require_head(_actor(), v_what);
  END IF;
  RETURN NEW;
END $$;

-- --------------------------------------------------------------- outwards

CREATE TABLE outwards (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  outward_no    text NOT NULL UNIQUE,
  kind          text NOT NULL CHECK (kind IN ('job_work', 'returnable')),
  outward_date  date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  job_worker_id bigint REFERENCES job_workers,
  party         text NOT NULL CHECK (btrim(party) <> ''),
  challan_no    text NOT NULL CHECK (btrim(challan_no) <> ''),
  po_no         text,
  purpose       text NOT NULL CHECK (btrim(purpose) <> ''),
  dispatch_via  text,
  vehicle_no    text,
  expected_back date NOT NULL,
  sent_by       bigint NOT NULL REFERENCES app_users,
  sent_at       timestamptz NOT NULL DEFAULT now(),
  closed_by     bigint REFERENCES app_users,
  closed_at     timestamptz,
  close_note    text,
  CHECK ((kind = 'job_work') = (job_worker_id IS NOT NULL)),
  CHECK (expected_back >= outward_date)
);
CALL _protect_table('outwards');

CREATE TABLE outward_lines (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  outward_id         bigint NOT NULL REFERENCES outwards,
  lot_id             bigint NOT NULL REFERENCES stock_lots,
  source_location_id bigint NOT NULL REFERENCES stock_locations,
  hsn_code           text,
  value_rs           numeric(16,2) NOT NULL CHECK (value_rs >= 0),
  sent_kg            numeric(14,3) NOT NULL CHECK (sent_kg > 0),
  sent_bags          int NOT NULL,
  sent_loose_kg      numeric(14,3) NOT NULL,
  send_movement_id   bigint NOT NULL UNIQUE REFERENCES movements,
  is_cancelled       boolean NOT NULL DEFAULT false
);
CALL _protect_table('outward_lines');
CREATE INDEX ON outward_lines (outward_id);

-- What came back, what was lost in the process, and what was written off when an outward was closed.
CREATE TABLE outward_receipts (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  outward_line_id  bigint NOT NULL REFERENCES outward_lines,
  kind             text NOT NULL CHECK (kind IN ('received', 'loss', 'written_off')),
  kg               numeric(14,3) NOT NULL CHECK (kg > 0),
  received_date    date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  their_challan_no text,
  note             text,
  movement_id      bigint NOT NULL UNIQUE REFERENCES movements,
  entered_by       bigint NOT NULL REFERENCES app_users,
  entered_at       timestamptz NOT NULL DEFAULT now(),
  is_reversed      boolean NOT NULL DEFAULT false
);
CALL _protect_table('outward_receipts');
CREATE INDEX ON outward_receipts (outward_line_id);

-- One row per line still on record, with what is still away.
CREATE VIEW outward_balances AS
SELECT ol.id AS line_id, o.id AS outward_id, o.outward_no, o.kind, o.outward_date, o.party, o.job_worker_id,
       o.challan_no, o.po_no, o.purpose, o.dispatch_via, o.vehicle_no, o.expected_back, o.sent_by, o.sent_at,
       o.closed_at, o.close_note, ol.lot_id, l.lot_no, l.pool, l.item_id, ol.hsn_code, ol.value_rs,
       ol.sent_kg, ol.sent_bags, ol.source_location_id,
       coalesce(sum(r.kg) FILTER (WHERE r.kind = 'received'), 0)::numeric(14,3) AS received_kg,
       coalesce(sum(r.kg) FILTER (WHERE r.kind = 'loss'), 0)::numeric(14,3) AS loss_kg,
       coalesce(sum(r.kg) FILTER (WHERE r.kind = 'written_off'), 0)::numeric(14,3) AS written_off_kg,
       (ol.sent_kg - coalesce(sum(r.kg), 0))::numeric(14,3) AS away_kg
  FROM outward_lines ol
  JOIN outwards o ON o.id = ol.outward_id
  JOIN stock_lots l ON l.id = ol.lot_id
  LEFT JOIN outward_receipts r ON r.outward_line_id = ol.id AND NOT r.is_reversed
 WHERE NOT ol.is_cancelled
 GROUP BY ol.id, o.id, l.id;
GRANT SELECT ON outward_balances TO rc_app, rc_report;

-- p_lines: [{"location_id", "kg", "bags"?, "loose_kg"?, "hsn"?, "value"?}, ...]
-- A line's value is what was given, or else its kg at the lot's cost.
CREATE FUNCTION send_outward(
  p_kind text, p_job_worker_id bigint, p_party text, p_challan_no text, p_po_no text, p_purpose text,
  p_dispatch_via text, p_vehicle_no text, p_expected_back date, p_lines jsonb
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_party text;
  v_no text;
  v_id bigint;
  v_move bigint;
  ln record;
  m movements;
BEGIN
  IF p_kind NOT IN ('job_work', 'returnable') THEN
    RAISE EXCEPTION 'Say whether this is job work or a returnable' USING ERRCODE = 'RC008';
  END IF;
  IF p_kind = 'job_work' THEN
    SELECT name INTO v_party FROM job_workers WHERE id = p_job_worker_id AND is_active;
    IF v_party IS NULL THEN
      RAISE EXCEPTION 'Choose the job worker. A new one is added on Setup → Job workers' USING ERRCODE = 'RC008';
    END IF;
  ELSE
    v_party := _require_text(p_party, 'Where it is going');
  END IF;
  PERFORM _require_text(p_purpose, CASE p_kind WHEN 'job_work' THEN 'The process' ELSE 'Why it is going' END);
  IF p_expected_back IS NULL THEN
    RAISE EXCEPTION 'Enter the date it should be back by' USING ERRCODE = 'RC008';
  END IF;
  IF p_expected_back < v_today THEN
    RAISE EXCEPTION 'The date it should be back by cannot be in the past' USING ERRCODE = 'RC008';
  END IF;
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'Enter kg for at least one lot' USING ERRCODE = 'RC008';
  END IF;

  v_no := _next_doc_no('outward');
  INSERT INTO outwards (outward_no, kind, outward_date, job_worker_id, party, challan_no, po_no, purpose,
                        dispatch_via, vehicle_no, expected_back, sent_by)
  VALUES (v_no, p_kind, v_today, CASE WHEN p_kind = 'job_work' THEN p_job_worker_id END, v_party,
          coalesce(nullif(btrim(p_challan_no), ''), v_no), nullif(btrim(p_po_no), ''), btrim(p_purpose),
          nullif(btrim(p_dispatch_via), ''), nullif(btrim(p_vehicle_no), ''), p_expected_back, a.user_id)
  RETURNING id INTO v_id;

  -- Locations are taken in id order so two outwards cannot wait on each other.
  FOR ln IN
    SELECT * FROM jsonb_to_recordset(p_lines)
      AS x(location_id bigint, kg numeric, bags int, loose_kg numeric, hsn text, value numeric)
     ORDER BY location_id
  LOOP
    IF ln.value IS NOT NULL AND (ln.value < 0 OR ln.value <> round(ln.value, 2)) THEN
      RAISE EXCEPTION 'Value must be rupees with at most 2 decimals' USING ERRCODE = 'RC008';
    END IF;
    v_move := _move_out(a, ln.location_id, 'AWAY', NULL, ln.kg, ln.bags, ln.loose_kg,
      CASE p_kind WHEN 'job_work' THEN 'Job work at ' ELSE 'Returnable to ' END || v_party || ': ' || btrim(p_purpose),
      'outward', v_no);
    SELECT * INTO STRICT m FROM movements WHERE id = v_move;
    INSERT INTO outward_lines (outward_id, lot_id, source_location_id, hsn_code, value_rs, sent_kg, sent_bags, sent_loose_kg, send_movement_id)
    VALUES (v_id, m.lot_id, ln.location_id, nullif(btrim(ln.hsn), ''),
            coalesce(ln.value, round(m.qty_kg * m.cost_per_kg, 2)), m.qty_kg, m.bags, m.loose_kg, v_move);
  END LOOP;
  RETURN v_id;
END $$;

-- What came back on one line. Part may come back now and the rest later.
-- Process loss needs a note and is posted on its own, so "Out to come back" empties completely.
CREATE FUNCTION receive_outward(
  p_line_id bigint, p_kg numeric, p_bags int, p_loose_kg numeric, p_sub_location_id bigint,
  p_their_challan_no text, p_loss_kg numeric, p_note text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  b outward_balances;
  l stock_lots;
  k record;
  v_kg numeric := coalesce(p_kg, 0);
  v_loss numeric := coalesce(p_loss_kg, 0);
  v_move bigint;
BEGIN
  PERFORM 1 FROM outward_lines WHERE id = p_line_id FOR UPDATE;
  SELECT * INTO b FROM outward_balances WHERE line_id = p_line_id;
  IF NOT FOUND OR b.away_kg <= 0 THEN
    RAISE EXCEPTION 'Nothing is still out on this line' USING ERRCODE = 'RC008';
  END IF;
  SELECT * INTO STRICT l FROM stock_lots WHERE id = b.lot_id;
  PERFORM _require_pool(a, l.pool);
  PERFORM _check_kg(v_kg, 'Kg received back', true);
  PERFORM _check_kg(v_loss, 'Process loss', true);
  IF v_kg + v_loss = 0 THEN
    RAISE EXCEPTION 'Enter the kg that came back, or the process loss' USING ERRCODE = 'RC008';
  END IF;
  IF v_kg + v_loss > b.away_kg THEN
    RAISE EXCEPTION 'Only % kg is still out on %', b.away_kg, b.outward_no USING ERRCODE = 'RC008';
  END IF;

  IF v_kg > 0 THEN
    IF p_sub_location_id IS NULL THEN
      RAISE EXCEPTION 'Say which bay it goes into' USING ERRCODE = 'RC008';
    END IF;
    SELECT * INTO k FROM _packing(l.item_id, v_kg, p_bags, p_loose_kg);
    v_move := _apply_movement(a, l.id, NULL, 'AWAY', l.pool, NULL, _location_for(l.id, p_sub_location_id),
      v_kg, k.p_bags, k.p_loose, 'Back from ' || b.party || coalesce(': ' || nullif(btrim(p_note), ''), ''), 'outward', b.outward_no);
    INSERT INTO outward_receipts (outward_line_id, kind, kg, their_challan_no, note, movement_id, entered_by)
    VALUES (p_line_id, 'received', v_kg, nullif(btrim(p_their_challan_no), ''), nullif(btrim(p_note), ''), v_move, a.user_id);
  END IF;

  IF v_loss > 0 THEN
    PERFORM _require_text(p_note, 'A note explaining the process loss');
    v_move := _apply_movement(a, l.id, NULL, 'AWAY', 'ADJUSTMENT', NULL, NULL,
      v_loss, 0, 0, 'Process loss at ' || b.party || ': ' || btrim(p_note), 'outward', b.outward_no);
    INSERT INTO outward_receipts (outward_line_id, kind, kg, their_challan_no, note, movement_id, entered_by)
    VALUES (p_line_id, 'loss', v_loss, nullif(btrim(p_their_challan_no), ''), btrim(p_note), v_move, a.user_id);
  END IF;
END $$;

-- Ends an outward with material still away, for example when the job worker will not return the rest.
-- What is still out is written off with the reason, so a head must do it.
CREATE FUNCTION close_outward(p_outward_id bigint, p_note text) RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_note text := _require_text(p_note, 'Reason for closing');
  o outwards;
  b record;
  v_move bigint;
  v_total numeric := 0;
BEGIN
  PERFORM _require_head(a, 'Closing an outward with material still away');
  SELECT * INTO o FROM outwards WHERE id = p_outward_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Outward % does not exist', p_outward_id USING ERRCODE = 'RC008'; END IF;
  IF o.closed_at IS NOT NULL THEN
    RAISE EXCEPTION '% is already closed', o.outward_no USING ERRCODE = 'RC008';
  END IF;
  FOR b IN SELECT * FROM outward_balances WHERE outward_id = o.id AND away_kg > 0 ORDER BY line_id LOOP
    PERFORM 1 FROM outward_lines WHERE id = b.line_id FOR UPDATE;
    v_move := _apply_movement(a, b.lot_id, NULL, 'AWAY', 'ADJUSTMENT', NULL, NULL,
      b.away_kg, 0, 0, 'Not coming back from ' || o.party || ': ' || v_note, 'outward', o.outward_no);
    INSERT INTO outward_receipts (outward_line_id, kind, kg, note, movement_id, entered_by)
    VALUES (b.line_id, 'written_off', b.away_kg, v_note, v_move, a.user_id);
    v_total := v_total + b.away_kg;
  END LOOP;
  UPDATE outwards SET closed_by = a.user_id, closed_at = now(), close_note = v_note WHERE id = o.id;
  RETURN v_total;
END $$;

-- Reversing the sending of a line takes it off the outward; reversing a receipt puts it back out.
CREATE FUNCTION _outward_on_reverse(p_movement_id bigint, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_line bigint;
  v_closed boolean;
BEGIN
  SELECT ol.id, o.closed_at IS NOT NULL INTO v_line, v_closed
    FROM outward_lines ol JOIN outwards o ON o.id = ol.outward_id
   WHERE ol.send_movement_id = p_movement_id
      OR ol.id = (SELECT outward_line_id FROM outward_receipts WHERE movement_id = p_movement_id);
  IF v_closed THEN
    RAISE EXCEPTION 'That outward is closed' USING ERRCODE = 'RC008';
  END IF;
  IF EXISTS (SELECT 1 FROM outward_lines WHERE id = v_line AND send_movement_id = p_movement_id) THEN
    IF EXISTS (SELECT 1 FROM outward_receipts WHERE outward_line_id = v_line AND NOT is_reversed) THEN
      RAISE EXCEPTION 'Some of this has come back. Reverse what came back first' USING ERRCODE = 'RC008';
    END IF;
    UPDATE outward_lines SET is_cancelled = true WHERE id = v_line;
  ELSE
    UPDATE outward_receipts SET is_reversed = true WHERE movement_id = p_movement_id;
  END IF;
END $$;
UPDATE doc_types SET on_reverse = '_outward_on_reverse' WHERE code = 'outward';

-- ITC-04: goods sent to job workers, and goods received back or lost in the process, line by line.
CREATE VIEW itc04_register AS
SELECT 'sent' AS direction, o.outward_date AS on_date, o.outward_no, o.challan_no, NULL::text AS their_challan_no,
       w.name AS job_worker, w.gstin, w.state, i.item_code, i.item_name, ol.hsn_code, l.lot_no,
       ol.sent_kg AS kg, ol.value_rs, o.purpose AS process
  FROM outward_lines ol JOIN outwards o ON o.id = ol.outward_id JOIN job_workers w ON w.id = o.job_worker_id
  JOIN stock_lots l ON l.id = ol.lot_id JOIN items i ON i.id = l.item_id
 WHERE o.kind = 'job_work' AND NOT ol.is_cancelled
UNION ALL
SELECT CASE r.kind WHEN 'received' THEN 'received' WHEN 'loss' THEN 'process loss' ELSE 'written off' END,
       r.received_date, o.outward_no, o.challan_no, r.their_challan_no,
       w.name, w.gstin, w.state, i.item_code, i.item_name, ol.hsn_code, l.lot_no,
       r.kg, round(ol.value_rs * r.kg / ol.sent_kg, 2), o.purpose
  FROM outward_receipts r JOIN outward_lines ol ON ol.id = r.outward_line_id JOIN outwards o ON o.id = ol.outward_id
  JOIN job_workers w ON w.id = o.job_worker_id JOIN stock_lots l ON l.id = ol.lot_id JOIN items i ON i.id = l.item_id
 WHERE o.kind = 'job_work' AND NOT r.is_reversed;
GRANT SELECT ON itc04_register TO rc_app, rc_report;

-- --------------------------------------------- stock that is away still counts

CREATE OR REPLACE VIEW item_stock AS
SELECT item_id, pool, sum(total_kg) AS total_kg, sum(reserved_kg) AS reserved_kg,
       sum(total_kg) - sum(reserved_kg) AS free_kg, sum(in_transit_kg) AS in_transit_kg, sum(away_kg) AS away_kg
  FROM (
    SELECT l.item_id, l.pool, s.qty_kg AS total_kg, 0::numeric AS reserved_kg, 0::numeric AS in_transit_kg, 0::numeric AS away_kg
      FROM stock_locations s JOIN stock_lots l ON l.id = s.lot_id
    UNION ALL SELECT item_id, pool, 0, open_kg, 0, 0 FROM reservations WHERE open_kg > 0
    UNION ALL SELECT item_id, pool, 0, 0, in_transit_kg, 0 FROM in_transit_stock
    UNION ALL SELECT item_id, pool, 0, 0, 0, away_kg FROM outward_balances WHERE away_kg > 0
  ) x
 GROUP BY item_id, pool;

CREATE OR REPLACE VIEW stock_valuation AS
SELECT l.pool, s.godown_id, sum(s.qty_kg) AS kg, sum(s.qty_kg * l.cost_per_kg) AS value, NULL::text AS outside
  FROM stock_locations s JOIN stock_lots l ON l.id = s.lot_id WHERE s.qty_kg > 0 GROUP BY l.pool, s.godown_id
UNION ALL
SELECT t.pool, NULL, sum(t.in_transit_kg), sum(t.in_transit_kg * l.cost_per_kg), 'In transit'
  FROM in_transit_stock t JOIN stock_lots l ON l.id = t.lot_id GROUP BY t.pool
UNION ALL
SELECT b.pool, NULL, sum(b.away_kg), sum(b.away_kg * l.cost_per_kg), 'Out to come back'
  FROM outward_balances b JOIN stock_lots l ON l.id = b.lot_id WHERE b.away_kg > 0 GROUP BY b.pool;

CREATE OR REPLACE VIEW stock_value_from_movements AS
SELECT coalesce(sum(CASE WHEN tp.is_pool OR m.to_place IN ('TRANSIT', 'AWAY') THEN m.qty_kg * m.cost_per_kg ELSE 0 END)
              - sum(CASE WHEN fp.is_pool OR m.from_place IN ('TRANSIT', 'AWAY') THEN m.qty_kg * m.cost_per_kg ELSE 0 END), 0) AS value
  FROM movements m JOIN places fp ON fp.code = m.from_place JOIN places tp ON tp.code = m.to_place;

-- Trace shows a lot that is out with a job worker as stock, where it is.
CREATE OR REPLACE FUNCTION trace_forward(p_ref text)
RETURNS TABLE (depth int, lot_no text, made_by text, item_code text, item_name text, stock_kg numeric, stock_at text, went_out text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH RECURSIVE start AS (
    SELECT DISTINCT s.lot_no FROM stock_lots s WHERE s.supplier_batch_no = btrim(p_ref) OR s.lot_no = btrim(p_ref)
  ), used AS (
    SELECT DISTINCT u.lot_no AS input, w.lot_no AS output, w.wo_no
      FROM work_order_usage u JOIN work_orders w ON w.id = u.work_order_id WHERE u.net_kg > 0
  ), t AS (
    SELECT 0 AS depth, s.lot_no, NULL::text AS made_by FROM start s
    UNION ALL
    SELECT t.depth + 1, u.output, u.wo_no FROM t JOIN used u ON u.input = t.lot_no
  ) CYCLE lot_no SET looped USING path,
  reached AS (
    SELECT min(t.depth) AS depth, t.lot_no, min(t.made_by) AS made_by FROM t WHERE NOT t.looped GROUP BY t.lot_no
  ), found AS (
    -- a work order still running has no lots yet, but the material is in it
    SELECT r.*, s.item_id FROM reached r JOIN (SELECT DISTINCT lot_no, item_id FROM stock_lots) s USING (lot_no)
    UNION
    SELECT r.*, w.product_id FROM reached r JOIN work_orders w USING (lot_no)
     WHERE NOT EXISTS (SELECT 1 FROM stock_lots x WHERE x.lot_no = r.lot_no)
  )
  SELECT f.depth, f.lot_no, f.made_by, i.item_code, i.item_name, coalesce(st.kg, 0), st.places, o.went
    FROM found f
    JOIN items i ON i.id = f.item_id
    LEFT JOIN LATERAL (
      SELECT sum(kg) AS kg, string_agg(label || ': ' || kg || ' kg', '; ' ORDER BY label) AS places FROM (
        SELECT p.name || ', ' || sp.godown_name AS label, sum(sp.qty_kg) AS kg
          FROM stock_position sp JOIN places p ON p.code = sp.pool WHERE sp.lot_no = f.lot_no AND sp.item_id = f.item_id GROUP BY 1
        UNION ALL
        SELECT 'In transit ' || it.challan_no, sum(it.in_transit_kg) FROM in_transit_stock it
         WHERE it.lot_no = f.lot_no AND it.item_id = f.item_id GROUP BY 1
        UNION ALL
        SELECT 'Out to come back ' || ob.outward_no || ' (' || ob.party || ')', sum(ob.away_kg) FROM outward_balances ob
         WHERE ob.lot_no = f.lot_no AND ob.item_id = f.item_id AND ob.away_kg > 0 GROUP BY 1
      ) x
    ) st ON true
    LEFT JOIN LATERAL (
      SELECT string_agg(label || ': ' || kg || ' kg', '; ' ORDER BY label) AS went FROM (
        SELECT p.name || coalesce(' ' || m.doc_ref, '') AS label, sum(m.qty_kg) AS kg
          FROM movements m JOIN stock_lots s ON s.id = m.lot_id JOIN places p ON p.code = m.to_place
         WHERE s.lot_no = f.lot_no AND s.item_id = f.item_id AND m.to_place IN ('DISPATCH', 'SALE', 'SAMPLE', 'SUPPLIER')
           AND NOT m.is_reversal AND NOT EXISTS (SELECT 1 FROM movements x WHERE x.reverses_movement_id = m.id)
         GROUP BY 1
      ) x
    ) o ON true
   ORDER BY f.depth, f.lot_no, i.item_name;
$$;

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
  FROM item_reorder r WHERE r.needs_reorder
UNION ALL
SELECT 'outward_overdue', b.outward_no,
       trim_scale(sum(b.away_kg)) || ' kg still with ' || b.party || ', due back ' || to_char(b.expected_back, 'DD Mon YYYY'),
       b.expected_back::timestamp AT TIME ZONE 'Asia/Kolkata'
  FROM outward_balances b
 WHERE b.away_kg > 0 AND b.expected_back < (now() AT TIME ZONE 'Asia/Kolkata')::date
 GROUP BY b.outward_no, b.party, b.expected_back;

GRANT EXECUTE ON FUNCTION send_outward, receive_outward, close_outward TO rc_app;

-- migrate:down
-- Forward-only.
