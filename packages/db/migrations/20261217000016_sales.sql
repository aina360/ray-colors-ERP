-- migrate:up
-- The Sales module, first part: parties, sales orders, and each dispatch from plan to gate.
-- It follows Ray Colors' dispatch design (their "Ray Dispatch" app and its Sales Orders tab):
--   Sales books the order          → sales_orders, one product each, as one row of their tab
--   Sales plans a dispatch         → finished goods are reserved for it in Store
--   Dispatch loads it              → the FG leaves Store as a 'dispatch' movement (only this way now)
--   Accounts enters the invoice
--   Security lets the vehicle out  → gate pass
-- Prices are not kept; the invoice is made in their accounting software and only its number is entered.

-- ------------------------------------------------------------------ who may

-- Sales work: booking orders and planning dispatches. Management may do anything.
CREATE FUNCTION _require_position(a actor, p_codes text[], p_action text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF a.is_management THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM positions WHERE id = a.position_id AND position_code = ANY (p_codes)) THEN
    RAISE EXCEPTION '% is for % only; % cannot do this', p_action,
      (SELECT string_agg(position_name, ', ' ORDER BY id) FROM positions WHERE position_code = ANY (p_codes)), a.position_name
      USING ERRCODE = 'RC007';
  END IF;
END $$;

CREATE FUNCTION _require_sales(a actor, p_action text) RETURNS void
LANGUAGE sql AS $$ SELECT _require_position(a, ARRAY['SALES_HEAD', 'SALES'], p_action) $$;

-- ---------------------------------------------------------------- parties

CREATE TABLE parties (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name         text NOT NULL UNIQUE CHECK (btrim(name) <> ''),
  gstin        text CHECK (gstin ~ '^[0-9]{2}[0-9A-Z]{13}$'),
  state        text NOT NULL CHECK (btrim(state) <> ''),
  city         text,
  contact_name text,
  phone        text,
  is_active    boolean NOT NULL DEFAULT true
);
CALL _protect_table('parties');

CREATE FUNCTION _guard_party() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF session_user = 'rc_owner' THEN RETURN NEW; END IF;
  PERFORM _require_sales(_actor(), 'Changing parties');
  RETURN NEW;
END $$;
CREATE TRIGGER guard BEFORE INSERT OR UPDATE ON parties FOR EACH ROW EXECUTE FUNCTION _guard_party();
GRANT INSERT, UPDATE ON parties TO rc_app;

-- ----------------------------------------------------------- sales orders

INSERT INTO doc_counters (series, prefix) VALUES ('sales_order', 'SO-'), ('dispatch', 'DSP-'), ('gate_pass', 'GP-');

CREATE TABLE sales_orders (
  id                    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  so_no                 text NOT NULL UNIQUE,
  order_date            date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  party_id              bigint NOT NULL REFERENCES parties,
  item_id               bigint NOT NULL REFERENCES items,
  qty_kg                numeric(14,3) NOT NULL CHECK (qty_kg > 0),
  po_no                 text,
  po_date               date,
  preferred_transporter text,
  transport_terms       text,
  dispatch_by           date,
  remarks               text,
  status                text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  close_reason          text,
  created_by            bigint NOT NULL REFERENCES app_users,
  created_at            timestamptz NOT NULL DEFAULT now(),
  closed_by             bigint REFERENCES app_users,
  closed_at             timestamptz
);
CALL _protect_table('sales_orders');

-- Their "Adjustment by Sales" column: kg added to or taken off an order, with the reason.
CREATE TABLE sales_order_adjustments (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sales_order_id bigint NOT NULL REFERENCES sales_orders,
  kg             numeric(14,3) NOT NULL CHECK (kg <> 0),
  reason         text NOT NULL CHECK (btrim(reason) <> ''),
  adjusted_by    bigint NOT NULL REFERENCES app_users,
  adjusted_at    timestamptz NOT NULL DEFAULT now()
);
CALL _protect_table('sales_order_adjustments', true);

-- ------------------------------------------------------------- dispatches

CREATE TABLE dispatches (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dispatch_no    text NOT NULL UNIQUE,
  sales_order_id bigint NOT NULL REFERENCES sales_orders,
  godown_id      bigint NOT NULL REFERENCES godowns,
  planned_kg     numeric(14,3) NOT NULL CHECK (planned_kg > 0),
  planned_date   date NOT NULL,
  transporter    text,
  note           text,
  status         text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'loaded', 'invoiced', 'gone', 'cancelled')),
  planned_by     bigint NOT NULL REFERENCES app_users,
  planned_at     timestamptz NOT NULL DEFAULT now(),
  vehicle_no     text,
  driver_name    text,
  driver_phone   text,
  lr_no          text,
  loaded_by      bigint REFERENCES app_users,
  loaded_at      timestamptz,
  invoice_no     text UNIQUE,
  invoice_date   date,
  eway_bill_no   text,
  invoiced_by    bigint REFERENCES app_users,
  invoiced_at    timestamptz,
  gate_pass_no   text UNIQUE,
  gate_note      text,
  gone_by        bigint REFERENCES app_users,
  gone_at        timestamptz,
  cancel_reason  text,
  cancelled_by   bigint REFERENCES app_users,
  cancelled_at   timestamptz
);
CALL _protect_table('dispatches');
CREATE INDEX ON dispatches (sales_order_id);

CREATE TABLE dispatch_lines (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dispatch_id bigint NOT NULL REFERENCES dispatches,
  lot_id      bigint NOT NULL REFERENCES stock_lots,
  location_id bigint NOT NULL REFERENCES stock_locations,
  kg          numeric(14,3) NOT NULL CHECK (kg > 0),
  bags        int NOT NULL,
  loose_kg    numeric(14,3) NOT NULL,
  movement_id bigint NOT NULL UNIQUE REFERENCES movements,
  is_reversed boolean NOT NULL DEFAULT false
);
CALL _protect_table('dispatch_lines');
CREATE INDEX ON dispatch_lines (dispatch_id);

-- Kg loaded on each dispatch, what has been reversed left out.
CREATE VIEW dispatch_loaded AS
SELECT d.id AS dispatch_id, coalesce(sum(l.kg) FILTER (WHERE NOT l.is_reversed), 0)::numeric(14,3) AS loaded_kg,
       coalesce(sum(l.bags) FILTER (WHERE NOT l.is_reversed), 0)::int AS loaded_bags
  FROM dispatches d LEFT JOIN dispatch_lines l ON l.dispatch_id = d.id GROUP BY d.id;

-- The Sales Orders tab: ordered (with adjustments), dispatched till date, balance, and what is planned.
CREATE VIEW sales_order_book AS
SELECT o.id, o.so_no, o.order_date, o.party_id, p.name AS party, o.item_id, i.item_code, i.item_name,
       o.qty_kg, coalesce(adj.kg, 0)::numeric(14,3) AS adjusted_kg, (o.qty_kg + coalesce(adj.kg, 0))::numeric(14,3) AS ordered_kg,
       coalesce(dsp.kg, 0)::numeric(14,3) AS dispatched_kg,
       (o.qty_kg + coalesce(adj.kg, 0) - coalesce(dsp.kg, 0))::numeric(14,3) AS balance_kg,
       coalesce(pl.kg, 0)::numeric(14,3) AS planned_kg,
       greatest(o.qty_kg + coalesce(adj.kg, 0) - coalesce(dsp.kg, 0) - coalesce(pl.kg, 0), 0)::numeric(14,3) AS to_plan_kg,
       dsp.last_at AS last_dispatch_at, o.po_no, o.po_date, o.preferred_transporter, o.transport_terms, o.dispatch_by, o.remarks,
       o.status, o.close_reason, o.created_by, o.created_at, o.closed_at
  FROM sales_orders o JOIN parties p ON p.id = o.party_id JOIN items i ON i.id = o.item_id
  LEFT JOIN (SELECT sales_order_id, sum(kg) AS kg FROM sales_order_adjustments GROUP BY 1) adj ON adj.sales_order_id = o.id
  LEFT JOIN (SELECT d.sales_order_id, sum(dl.loaded_kg) AS kg, max(d.loaded_at) AS last_at
               FROM dispatches d JOIN dispatch_loaded dl ON dl.dispatch_id = d.id WHERE d.status <> 'cancelled' GROUP BY 1) dsp ON dsp.sales_order_id = o.id
  LEFT JOIN (SELECT sales_order_id, sum(planned_kg) AS kg FROM dispatches WHERE status = 'planned' GROUP BY 1) pl ON pl.sales_order_id = o.id;

GRANT SELECT ON dispatch_loaded, sales_order_book TO rc_app, rc_report;

-- An order closes on its own once everything is dispatched, and opens again if a dispatch is reversed.
CREATE FUNCTION _sync_sales_order(p_id bigint) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  b sales_order_book;
BEGIN
  SELECT * INTO STRICT b FROM sales_order_book WHERE id = p_id;
  IF b.status = 'open' AND b.balance_kg <= 0 AND b.planned_kg = 0 THEN
    UPDATE sales_orders SET status = 'closed', close_reason = 'Fully dispatched', closed_by = (_actor()).user_id, closed_at = now() WHERE id = p_id;
  ELSIF b.status = 'closed' AND b.close_reason = 'Fully dispatched' AND b.balance_kg > 0 THEN
    UPDATE sales_orders SET status = 'open', close_reason = NULL, closed_by = NULL, closed_at = NULL WHERE id = p_id;
  END IF;
END $$;

CREATE FUNCTION create_sales_order(
  p_party_id bigint, p_item_id bigint, p_qty_kg numeric, p_po_no text, p_po_date date,
  p_preferred_transporter text, p_transport_terms text, p_dispatch_by date, p_remarks text
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_id bigint;
BEGIN
  PERFORM _require_sales(a, 'Booking a sales order');
  IF NOT EXISTS (SELECT 1 FROM parties WHERE id = p_party_id AND is_active) THEN
    RAISE EXCEPTION 'Choose the party. A new one is added on Sales → Parties' USING ERRCODE = 'RC008';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM items WHERE id = p_item_id AND item_type = 'FG' AND is_active) THEN
    RAISE EXCEPTION 'Choose a finished product' USING ERRCODE = 'RC008';
  END IF;
  PERFORM _check_kg(p_qty_kg, 'Quantity');
  INSERT INTO sales_orders (so_no, party_id, item_id, qty_kg, po_no, po_date, preferred_transporter, transport_terms, dispatch_by, remarks, created_by)
  VALUES (_next_doc_no('sales_order'), p_party_id, p_item_id, p_qty_kg, nullif(btrim(p_po_no), ''), p_po_date,
          nullif(btrim(p_preferred_transporter), ''), nullif(btrim(p_transport_terms), ''), p_dispatch_by, nullif(btrim(p_remarks), ''), a.user_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Adds kg to an order (positive) or takes kg off it (negative). It cannot go below what is dispatched and planned.
CREATE FUNCTION adjust_sales_order(p_id bigint, p_kg numeric, p_reason text) RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_reason text := _require_text(p_reason, 'Reason');
  b sales_order_book;
BEGIN
  PERFORM _require_position(a, ARRAY['SALES_HEAD'], 'Changing the quantity of a sales order');
  PERFORM 1 FROM sales_orders WHERE id = p_id FOR UPDATE;
  SELECT * INTO b FROM sales_order_book WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sales order % does not exist', p_id USING ERRCODE = 'RC008'; END IF;
  IF b.status <> 'open' THEN RAISE EXCEPTION '% is closed', b.so_no USING ERRCODE = 'RC008'; END IF;
  IF p_kg IS NULL OR p_kg = 0 OR p_kg <> round(p_kg, 3) THEN
    RAISE EXCEPTION 'Enter the kg to add, or a minus figure to take off, with at most 3 decimals' USING ERRCODE = 'RC008';
  END IF;
  IF b.ordered_kg + p_kg < b.dispatched_kg + b.planned_kg THEN
    RAISE EXCEPTION '% kg is already dispatched or planned on %. The order cannot be less', b.dispatched_kg + b.planned_kg, b.so_no USING ERRCODE = 'RC008';
  END IF;
  INSERT INTO sales_order_adjustments (sales_order_id, kg, reason, adjusted_by) VALUES (p_id, p_kg, v_reason, a.user_id);
  PERFORM _sync_sales_order(p_id);
  RETURN b.ordered_kg + p_kg;
END $$;

-- Closes an order that will not be dispatched in full (the party cancelled the rest). Planned dispatches must go first.
CREATE FUNCTION close_sales_order(p_id bigint, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_reason text := _require_text(p_reason, 'Reason');
  b sales_order_book;
BEGIN
  PERFORM _require_position(a, ARRAY['SALES_HEAD'], 'Closing a sales order');
  PERFORM 1 FROM sales_orders WHERE id = p_id FOR UPDATE;
  SELECT * INTO b FROM sales_order_book WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sales order % does not exist', p_id USING ERRCODE = 'RC008'; END IF;
  IF b.status <> 'open' THEN RAISE EXCEPTION '% is already closed', b.so_no USING ERRCODE = 'RC008'; END IF;
  IF b.planned_kg > 0 THEN
    RAISE EXCEPTION 'A dispatch is still planned on %. Cancel it first', b.so_no USING ERRCODE = 'RC008';
  END IF;
  UPDATE sales_orders SET status = 'closed', close_reason = v_reason, closed_by = a.user_id, closed_at = now() WHERE id = p_id;
END $$;

-- ------------------------------------------------------------- dispatching

CREATE FUNCTION _dispatch_for_update(p_id bigint, p_status text) RETURNS dispatches
LANGUAGE plpgsql AS $$
DECLARE
  d dispatches;
BEGIN
  SELECT * INTO d FROM dispatches WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Dispatch % does not exist', p_id USING ERRCODE = 'RC008'; END IF;
  IF d.status <> p_status THEN
    RAISE EXCEPTION '% is %, not %', d.dispatch_no,
      CASE d.status WHEN 'gone' THEN 'already out of the gate' ELSE d.status END, p_status USING ERRCODE = 'RC008';
  END IF;
  RETURN d;
END $$;

-- Sales plans a dispatch from one unit. The kg is reserved in FG, so nobody else uses it.
CREATE FUNCTION plan_dispatch(p_sales_order_id bigint, p_godown_id bigint, p_kg numeric, p_planned_date date, p_transporter text, p_note text)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  b sales_order_book;
  v_no text;
  v_id bigint;
BEGIN
  PERFORM _require_sales(a, 'Planning a dispatch');
  PERFORM 1 FROM sales_orders WHERE id = p_sales_order_id FOR UPDATE;
  SELECT * INTO b FROM sales_order_book WHERE id = p_sales_order_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sales order % does not exist', p_sales_order_id USING ERRCODE = 'RC008'; END IF;
  IF b.status <> 'open' THEN RAISE EXCEPTION '% is closed', b.so_no USING ERRCODE = 'RC008'; END IF;
  IF NOT EXISTS (SELECT 1 FROM godowns WHERE id = p_godown_id AND is_active) THEN
    RAISE EXCEPTION 'Choose the unit it goes from' USING ERRCODE = 'RC008';
  END IF;
  PERFORM _check_kg(p_kg, 'Kg to dispatch');
  IF p_kg > b.to_plan_kg THEN
    RAISE EXCEPTION 'Only % kg of % is left to plan', b.to_plan_kg, b.so_no USING ERRCODE = 'RC008';
  END IF;
  IF p_planned_date IS NULL THEN RAISE EXCEPTION 'Enter the date it should go' USING ERRCODE = 'RC008'; END IF;
  v_no := _next_doc_no('dispatch');
  INSERT INTO dispatches (dispatch_no, sales_order_id, godown_id, planned_kg, planned_date, transporter, note, planned_by)
  VALUES (v_no, p_sales_order_id, p_godown_id, p_kg, p_planned_date,
          coalesce(nullif(btrim(p_transporter), ''), b.preferred_transporter), nullif(btrim(p_note), ''), a.user_id)
  RETURNING id INTO v_id;
  PERFORM store_reserve('dispatch', v_no, 'DISPATCH', b.item_id, 'FG', p_kg, p_needed_by => p_planned_date);
  RETURN v_id;
END $$;

CREATE FUNCTION cancel_dispatch(p_id bigint, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_reason text := _require_text(p_reason, 'Reason');
  d dispatches := _dispatch_for_update(p_id, 'planned');
BEGIN
  PERFORM _require_sales(a, 'Cancelling a planned dispatch');
  PERFORM store_release('dispatch', d.dispatch_no, v_reason);
  UPDATE dispatches SET status = 'cancelled', cancel_reason = v_reason, cancelled_by = a.user_id, cancelled_at = now() WHERE id = p_id;
END $$;

-- Dispatch loads the vehicle: the lots taken, and the vehicle. The FG leaves Store here.
-- p_lines: [{"location_id", "kg", "bags"?, "loose_kg"?}, ...], all from the planned unit.
-- Less than planned may go; the rest of the claim is let go. More may go only up to the order's balance.
CREATE FUNCTION load_dispatch(
  p_id bigint, p_lines jsonb, p_vehicle_no text, p_driver_name text, p_driver_phone text, p_lr_no text
) RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  d dispatches := _dispatch_for_update(p_id, 'planned');
  o sales_orders;
  b sales_order_book;
  ln record;
  s record;
  v_move bigint;
  m movements;
  v_total numeric := 0;
BEGIN
  PERFORM _require_pool(a, 'FG');
  PERFORM _require_text(p_vehicle_no, 'Vehicle no.');
  SELECT * INTO STRICT o FROM sales_orders WHERE id = d.sales_order_id FOR UPDATE;
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'Enter kg for at least one lot' USING ERRCODE = 'RC008';
  END IF;
  FOR ln IN SELECT * FROM jsonb_to_recordset(p_lines) AS x(location_id bigint, kg numeric, bags int, loose_kg numeric) ORDER BY location_id LOOP
    SELECT s2.godown_id, l.item_id, l.pool INTO s FROM stock_locations s2 JOIN stock_lots l ON l.id = s2.lot_id WHERE s2.id = ln.location_id;
    IF NOT FOUND OR s.item_id <> o.item_id OR s.pool <> 'FG' THEN
      RAISE EXCEPTION 'Load only finished goods of the product on %', o.so_no USING ERRCODE = 'RC008';
    END IF;
    IF s.godown_id <> d.godown_id THEN
      RAISE EXCEPTION 'This dispatch goes from %. Load from that unit, or ask Sales to plan it from another',
        (SELECT godown_name FROM godowns WHERE id = d.godown_id) USING ERRCODE = 'RC008';
    END IF;
    v_move := store_move_out(ln.location_id, 'DISPATCH', NULL, ln.kg, ln.bags, ln.loose_kg,
      'Dispatch to ' || (SELECT name FROM parties WHERE id = o.party_id) || ' against ' || o.so_no,
      'dispatch', d.dispatch_no, 'dispatch', d.dispatch_no);
    SELECT * INTO STRICT m FROM movements WHERE id = v_move;
    INSERT INTO dispatch_lines (dispatch_id, lot_id, location_id, kg, bags, loose_kg, movement_id)
    VALUES (d.id, m.lot_id, ln.location_id, m.qty_kg, m.bags, m.loose_kg, v_move);
    v_total := v_total + m.qty_kg;
  END LOOP;
  PERFORM store_release('dispatch', d.dispatch_no, 'Loaded ' || v_total || ' kg');
  UPDATE dispatches SET status = 'loaded', vehicle_no = upper(btrim(p_vehicle_no)), driver_name = nullif(btrim(p_driver_name), ''),
         driver_phone = nullif(btrim(p_driver_phone), ''), lr_no = nullif(btrim(p_lr_no), ''), loaded_by = a.user_id, loaded_at = now()
   WHERE id = d.id;
  SELECT * INTO b FROM sales_order_book WHERE id = o.id;
  IF b.balance_kg < 0 THEN
    RAISE EXCEPTION '% kg more than % still needs. Load less, or ask the Sales Head to add to the order', -b.balance_kg, o.so_no USING ERRCODE = 'RC008';
  END IF;
  PERFORM _sync_sales_order(o.id);
  RETURN v_total;
END $$;

CREATE FUNCTION invoice_dispatch(p_id bigint, p_invoice_no text, p_invoice_date date, p_eway_bill_no text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  d dispatches := _dispatch_for_update(p_id, 'loaded');
  v_no text := upper(btrim(_require_text(p_invoice_no, 'Invoice no.')));
BEGIN
  PERFORM _require_position(a, ARRAY['ACCOUNTS'], 'Entering an invoice');
  IF EXISTS (SELECT 1 FROM dispatches WHERE invoice_no = v_no) THEN
    RAISE EXCEPTION 'Invoice % is already on another dispatch', v_no USING ERRCODE = 'RC008';
  END IF;
  UPDATE dispatches SET status = 'invoiced', invoice_no = v_no, invoice_date = coalesce(p_invoice_date, (now() AT TIME ZONE 'Asia/Kolkata')::date),
         eway_bill_no = nullif(btrim(p_eway_bill_no), ''), invoiced_by = a.user_id, invoiced_at = now()
   WHERE id = d.id;
END $$;

-- Security checks the gate pass against the vehicle and lets it out.
CREATE FUNCTION let_out_dispatch(p_id bigint, p_vehicle_no text, p_note text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  d dispatches := _dispatch_for_update(p_id, 'invoiced');
  v_pass text;
BEGIN
  PERFORM _require_position(a, ARRAY['SECURITY'], 'Letting a vehicle out');
  IF upper(regexp_replace(coalesce(p_vehicle_no, ''), '[^A-Za-z0-9]', '', 'g')) <> upper(regexp_replace(d.vehicle_no, '[^A-Za-z0-9]', '', 'g')) THEN
    RAISE EXCEPTION 'The vehicle at the gate must be %, as loaded. Stop it and call Dispatch', d.vehicle_no USING ERRCODE = 'RC008';
  END IF;
  v_pass := _next_doc_no('gate_pass');
  UPDATE dispatches SET status = 'gone', gate_pass_no = v_pass, gate_note = nullif(btrim(p_note), ''), gone_by = a.user_id, gone_at = now()
   WHERE id = d.id;
  RETURN v_pass;
END $$;

-- A loaded line can be reversed (wrong lot, vehicle not taken) until the invoice is made.
CREATE FUNCTION _dispatch_on_reverse(p_movement_id bigint, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  l dispatch_lines;
  d dispatches;
BEGIN
  SELECT * INTO l FROM dispatch_lines WHERE movement_id = p_movement_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;   -- an old dispatch from before Sales
  SELECT * INTO STRICT d FROM dispatches WHERE id = l.dispatch_id FOR UPDATE;
  IF d.status IN ('invoiced', 'gone') THEN
    RAISE EXCEPTION '% is invoiced (%). It cannot be reversed in Store; the goods come back as a customer return', d.dispatch_no, d.invoice_no
      USING ERRCODE = 'RC008';
  END IF;
  UPDATE dispatch_lines SET is_reversed = true WHERE id = l.id;
  IF NOT EXISTS (SELECT 1 FROM dispatch_lines WHERE dispatch_id = d.id AND NOT is_reversed) THEN
    UPDATE dispatches SET status = 'cancelled', cancel_reason = 'Loading reversed: ' || p_reason, cancelled_by = (_actor()).user_id, cancelled_at = now()
     WHERE id = d.id;
  END IF;
  PERFORM _sync_sales_order(d.sales_order_id);
END $$;

-- Sales owns dispatch now: Store's Move screen no longer offers it.
UPDATE doc_types SET module = 'sales', on_reverse = '_dispatch_on_reverse' WHERE code = 'dispatch';
UPDATE pool_routes SET via = 'Sales → Dispatch' WHERE doc_type = 'dispatch';

-- The screens need the position code to leave out what Sales, Accounts or Security would be refused.
DROP FUNCTION session_person(text);
CREATE FUNCTION session_person(p_token_hash text)
RETURNS TABLE (id bigint, name text, username text, must_change_password boolean, position_id bigint, position_code text, position_name text,
               is_head boolean, is_management boolean, can_release_qc boolean, pools_handled text[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE sign_in_sessions s SET last_seen_at = now()
   WHERE s.token_hash = p_token_hash AND _session_is_live(s) AND s.last_seen_at < now() - interval '1 minute';
  RETURN QUERY
  SELECT u.id, u.name::text, a.username, a.is_temporary, p.id, p.position_code::text, p.position_name::text, p.is_head, p.is_management,
         p.can_release_qc, p.pools_handled::text[]
    FROM sign_in_sessions s JOIN sign_in_accounts a ON a.user_id = s.user_id
    JOIN app_users u ON u.id = s.user_id JOIN positions p ON p.id = u.position_id
   WHERE s.token_hash = p_token_hash AND _session_is_live(s) AND u.is_active AND p.is_active;
END $$;
GRANT EXECUTE ON FUNCTION session_person TO rc_app;

-- ------------------------------------------------------------------ alerts

CREATE VIEW sales_alerts AS
SELECT 'order_late' AS kind, b.so_no AS ref,
       b.party || ': ' || trim_scale(b.balance_kg) || ' kg of ' || b.item_name || ' was to go by ' || to_char(b.dispatch_by, 'DD Mon') AS message,
       b.dispatch_by::timestamp AT TIME ZONE 'Asia/Kolkata' AS since
  FROM sales_order_book b
 WHERE b.status = 'open' AND b.balance_kg > 0 AND b.dispatch_by < (now() AT TIME ZONE 'Asia/Kolkata')::date
UNION ALL
SELECT 'not_loaded', d.dispatch_no, 'Planned for ' || to_char(d.planned_date, 'DD Mon') || ' and not loaded yet',
       d.planned_date::timestamp AT TIME ZONE 'Asia/Kolkata'
  FROM dispatches d WHERE d.status = 'planned' AND d.planned_date < (now() AT TIME ZONE 'Asia/Kolkata')::date
UNION ALL
SELECT 'not_invoiced', d.dispatch_no, 'Loaded on ' || d.vehicle_no || ' and waiting for the invoice', d.loaded_at
  FROM dispatches d WHERE d.status = 'loaded' AND d.loaded_at < now() - interval '4 hours'
UNION ALL
SELECT 'at_gate', d.dispatch_no, d.vehicle_no || ' is invoiced and has not left', d.invoiced_at
  FROM dispatches d WHERE d.status = 'invoiced' AND d.invoiced_at < now() - interval '4 hours';
GRANT SELECT ON sales_alerts TO rc_app, rc_report;

GRANT EXECUTE ON FUNCTION create_sales_order, adjust_sales_order, close_sales_order, plan_dispatch, cancel_dispatch,
  load_dispatch, invoice_dispatch, let_out_dispatch TO rc_app;

-- migrate:down
-- Forward-only.
