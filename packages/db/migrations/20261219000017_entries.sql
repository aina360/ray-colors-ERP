-- migrate:up

-- Who may enter what, after checking every sign-in against Ray Colors' own dispatch notes.

-- Management may enter anything, and that includes the decision on material in Quarantine. Store heads still
-- cannot clear their own stock. Setup → Positions can switch this off again.
UPDATE positions SET can_release_qc = true WHERE position_code = 'MANAGEMENT';

-- A unit without a security guard: the Dispatch Incharge who sits there lets the vehicles out.
ALTER TABLE godowns ADD COLUMN has_guard boolean NOT NULL DEFAULT true;

-- "Invoice is prepared by either Dispatch or Accounts or Sales. All 3 can enter invoice number", and "multiple
-- products are to be sent in one invoice". So one number may cover several dispatches, if they are to the same
-- party on the same vehicle.
ALTER TABLE dispatches DROP CONSTRAINT dispatches_invoice_no_key;
CREATE INDEX ON dispatches (invoice_no);

CREATE FUNCTION _plate(p_vehicle_no text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT upper(regexp_replace(coalesce(p_vehicle_no, ''), '[^A-Za-z0-9]', '', 'g')) $$;

CREATE OR REPLACE FUNCTION invoice_dispatch(p_id bigint, p_invoice_no text, p_invoice_date date, p_eway_bill_no text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  d dispatches := _dispatch_for_update(p_id, 'loaded');
  v_no text := upper(btrim(_require_text(p_invoice_no, 'Invoice no.')));
  v_date date := coalesce(p_invoice_date, (now() AT TIME ZONE 'Asia/Kolkata')::date);
  x record;
BEGIN
  PERFORM _require_position(a, ARRAY['ACCOUNTS', 'DISPATCH', 'SALES_HEAD', 'SALES'], 'Entering an invoice');
  PERFORM pg_advisory_xact_lock(hashtextextended('invoice ' || v_no, 0));   -- two people entering one number at once
  FOR x IN SELECT o.dispatch_no, o.vehicle_no, o.invoice_date, s.party_id, p.name AS party
             FROM dispatches o JOIN sales_orders s ON s.id = o.sales_order_id JOIN parties p ON p.id = s.party_id WHERE o.invoice_no = v_no LOOP
    IF x.party_id <> (SELECT party_id FROM sales_orders WHERE id = d.sales_order_id) OR _plate(x.vehicle_no) <> _plate(d.vehicle_no) THEN
      RAISE EXCEPTION 'Invoice % is already on another dispatch: % for % on %. One invoice can cover several products only for one party on one vehicle',
        v_no, x.dispatch_no, x.party, x.vehicle_no USING ERRCODE = 'RC008';
    END IF;
    IF x.invoice_date <> v_date THEN
      RAISE EXCEPTION 'Invoice % is dated % on %. Enter the same date', v_no, to_char(x.invoice_date, 'DD Mon YYYY'), x.dispatch_no USING ERRCODE = 'RC008';
    END IF;
  END LOOP;
  UPDATE dispatches SET status = 'invoiced', invoice_no = v_no, invoice_date = v_date,
         eway_bill_no = nullif(btrim(p_eway_bill_no), ''), invoiced_by = a.user_id, invoiced_at = now()
   WHERE id = d.id;
END $$;

CREATE OR REPLACE FUNCTION let_out_dispatch(p_id bigint, p_vehicle_no text, p_note text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  d dispatches := _dispatch_for_update(p_id, 'invoiced');
  v_pass text;
BEGIN
  PERFORM _require_position(a, CASE WHEN (SELECT has_guard FROM godowns WHERE id = d.godown_id) THEN ARRAY['SECURITY'] ELSE ARRAY['SECURITY', 'DISPATCH'] END,
    'Letting a vehicle out of ' || (SELECT godown_name FROM godowns WHERE id = d.godown_id));
  IF _plate(p_vehicle_no) <> _plate(d.vehicle_no) THEN
    RAISE EXCEPTION 'The vehicle at the gate must be %, as loaded. Stop it and call Dispatch', d.vehicle_no USING ERRCODE = 'RC008';
  END IF;
  v_pass := _next_doc_no('gate_pass');
  UPDATE dispatches SET status = 'gone', gate_pass_no = v_pass, gate_note = nullif(btrim(p_note), ''), gone_by = a.user_id, gone_at = now()
   WHERE id = d.id;
  RETURN v_pass;
END $$;

-- "Give option to Sales and Dispatch to change the dispatch godown", because the material may be at another one.
-- Only before loading: once loaded, the stock has left the unit it was in.
CREATE TABLE dispatch_unit_changes (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dispatch_id    bigint NOT NULL REFERENCES dispatches,
  from_godown_id bigint NOT NULL REFERENCES godowns,
  to_godown_id   bigint NOT NULL REFERENCES godowns,
  reason         text NOT NULL CHECK (btrim(reason) <> ''),
  changed_by     bigint NOT NULL REFERENCES app_users,
  changed_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (from_godown_id <> to_godown_id)
);
CALL _protect_table('dispatch_unit_changes', true);
CREATE INDEX ON dispatch_unit_changes (dispatch_id);

CREATE FUNCTION change_dispatch_unit(p_id bigint, p_godown_id bigint, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  v_reason text := _require_text(p_reason, 'Reason');
  d dispatches := _dispatch_for_update(p_id, 'planned');
BEGIN
  PERFORM _require_position(a, ARRAY['DISPATCH', 'SALES_HEAD', 'SALES'], 'Changing the unit of a dispatch');
  IF NOT EXISTS (SELECT 1 FROM godowns WHERE id = p_godown_id AND is_active) THEN
    RAISE EXCEPTION 'Choose the unit it goes from' USING ERRCODE = 'RC008';
  END IF;
  IF p_godown_id = d.godown_id THEN
    RAISE EXCEPTION '% already goes from that unit', d.dispatch_no USING ERRCODE = 'RC008';
  END IF;
  INSERT INTO dispatch_unit_changes (dispatch_id, from_godown_id, to_godown_id, reason, changed_by)
  VALUES (d.id, d.godown_id, p_godown_id, v_reason, a.user_id);
  UPDATE dispatches SET godown_id = p_godown_id WHERE id = d.id;
END $$;
GRANT EXECUTE ON FUNCTION change_dispatch_unit TO rc_app;

-- Their alert times: 2 hours after the plan without an invoice, and 12 hours after the invoice without leaving.
CREATE OR REPLACE VIEW sales_alerts AS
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
SELECT 'not_invoiced', d.dispatch_no,
       CASE d.status WHEN 'loaded' THEN 'Loaded on ' || d.vehicle_no || ' and waiting for the invoice' ELSE 'Planned for today over 2 hours ago, and not loaded or invoiced' END,
       d.planned_at
  FROM dispatches d WHERE d.planned_at < now() - interval '2 hours'
   AND (d.status = 'loaded' OR (d.status = 'planned' AND d.planned_date = (now() AT TIME ZONE 'Asia/Kolkata')::date))
UNION ALL
SELECT 'at_gate', d.dispatch_no, d.vehicle_no || ' was invoiced over 12 hours ago and has not left', d.invoiced_at
  FROM dispatches d WHERE d.status = 'invoiced' AND d.invoiced_at < now() - interval '12 hours';

-- migrate:down
-- Forward-only.
