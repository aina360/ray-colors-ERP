-- migrate:up

-- ------------------------------------------------------------ traceability
-- Both walks go from lot number to lot number through work orders, however many stages there are
-- (raw material, chips, rework). Reversed and returned material is left out.

-- From a finished lot back to every supplier batch that went into it.
CREATE FUNCTION trace_back(p_lot_no text)
RETURNS TABLE (depth int, lot_no text, used_in text, used_kg numeric, item_code text, item_name text, pools text, origin text,
               supplier_batch_no text, grn_no text, grn_date date, supplier text, qc text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH RECURSIVE used AS (
    SELECT work_order_id, lot_no, item_id, sum(net_kg) AS kg FROM work_order_usage GROUP BY 1, 2, 3 HAVING sum(net_kg) > 0
  ), t AS (
    SELECT 0 AS depth, btrim(p_lot_no) AS lot_no, NULL::bigint AS item_id, NULL::text AS used_in, NULL::numeric AS used_kg
    UNION ALL
    SELECT t.depth + 1, u.lot_no, u.item_id, w.wo_no, u.kg
      FROM t JOIN work_orders w ON w.lot_no = t.lot_no JOIN used u ON u.work_order_id = w.id
  ) CYCLE lot_no SET looped USING path
  SELECT t.depth, t.lot_no, t.used_in, t.used_kg, i.item_code, i.item_name, l.pools, l.origin, l.batch,
         g.grn_no, g.grn_date, g.supplier,
         (SELECT string_agg(d.decision || ' ' || d.kg || ' kg by ' || u.name || coalesce(': ' || d.note, ''), '; ' ORDER BY d.id)
            FROM qc_decisions d JOIN app_users u ON u.id = d.decided_by JOIN stock_lots q ON q.id = d.lot_id
           WHERE q.lot_no = t.lot_no AND q.item_id = l.item_id
             AND NOT EXISTS (SELECT 1 FROM movements x WHERE x.reverses_movement_id = d.movement_id))
    FROM t
    JOIN LATERAL (
      SELECT s.item_id, string_agg(DISTINCT p.name, ', ') AS pools, min(s.origin) AS origin, min(s.supplier_batch_no) AS batch, min(s.id) AS first_lot
        FROM stock_lots s JOIN places p ON p.code = s.pool
       WHERE s.lot_no = t.lot_no AND (t.item_id IS NULL OR s.item_id = t.item_id)
       GROUP BY s.item_id
    ) l ON true
    JOIN items i ON i.id = l.item_id
    LEFT JOIN goods_inward_lines gl ON gl.lot_id = l.first_lot
    LEFT JOIN goods_inward g ON g.id = gl.goods_inward_id
   WHERE NOT t.looped
   ORDER BY t.path, t.depth, i.item_name;
$$;

-- From a supplier batch (or any lot) forward to every work order, lot and customer it reached.
CREATE FUNCTION trace_forward(p_ref text)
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

-- One lot number's whole life, every pool it has been in, with the balance after each entry.
-- "Balance" is what the godowns held of it; material in transit has left until it is received.
CREATE FUNCTION lot_ledger(p_lot_no text)
RETURNS TABLE (id bigint, moved_at timestamptz, item_name text, from_place text, from_spot text, to_place text, to_spot text,
               qty_kg numeric, balance_kg numeric, reason text, doc_ref text, is_reversal boolean, user_name text, position_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.id, m.moved_at, i.item_name, fp.name, fg.godown_name || ' / ' || fb.name, tp.name, tg.godown_name || ' / ' || tb.name, m.qty_kg,
         sum((m.to_location_id IS NOT NULL)::int * m.qty_kg - (m.from_location_id IS NOT NULL)::int * m.qty_kg) OVER (PARTITION BY m.item_id ORDER BY m.id),
         m.reason, m.doc_ref, m.is_reversal, u.name, po.position_name
    FROM movements m
    JOIN stock_lots l ON l.id = m.lot_id
    JOIN items i ON i.id = m.item_id
    JOIN places fp ON fp.code = m.from_place JOIN places tp ON tp.code = m.to_place
    JOIN app_users u ON u.id = m.user_id JOIN positions po ON po.id = m.position_id
    LEFT JOIN stock_locations fl ON fl.id = m.from_location_id LEFT JOIN godowns fg ON fg.id = fl.godown_id LEFT JOIN sub_locations fb ON fb.id = fl.sub_location_id
    LEFT JOIN stock_locations tl ON tl.id = m.to_location_id LEFT JOIN godowns tg ON tg.id = tl.godown_id LEFT JOIN sub_locations tb ON tb.id = tl.sub_location_id
   WHERE l.lot_no = btrim(p_lot_no)
   ORDER BY m.item_id, m.id;
$$;

GRANT EXECUTE ON FUNCTION trace_back, trace_forward, lot_ledger TO rc_app;

-- ----------------------------------------------------------------- reports

-- Kg and value by pool and godown. In-transit material is a row of its own, with no godown.
CREATE VIEW stock_valuation AS
SELECT l.pool, s.godown_id, sum(s.qty_kg) AS kg, sum(s.qty_kg * l.cost_per_kg) AS value
  FROM stock_locations s JOIN stock_lots l ON l.id = s.lot_id WHERE s.qty_kg > 0 GROUP BY l.pool, s.godown_id
UNION ALL
SELECT t.pool, NULL, sum(t.in_transit_kg), sum(t.in_transit_kg * l.cost_per_kg)
  FROM in_transit_stock t JOIN stock_lots l ON l.id = t.lot_id GROUP BY t.pool;

-- The same value worked out again from raw movements alone. Must equal stock_valuation.
CREATE VIEW stock_value_from_movements AS
SELECT coalesce(sum(CASE WHEN tp.is_pool OR m.to_place = 'TRANSIT' THEN m.qty_kg * m.cost_per_kg ELSE 0 END)
              - sum(CASE WHEN fp.is_pool OR m.from_place = 'TRANSIT' THEN m.qty_kg * m.cost_per_kg ELSE 0 END), 0) AS value
  FROM movements m JOIN places fp ON fp.code = m.from_place JOIN places tp ON tp.code = m.to_place;

-- Age runs from origin date. The last band starts where a lot can become non-moving.
CREATE VIEW stock_ageing AS
SELECT pool, item_id, item_name,
       coalesce(sum(qty_kg) FILTER (WHERE age_days <= 30), 0) AS kg_0_30,
       coalesce(sum(qty_kg) FILTER (WHERE age_days BETWEEN 31 AND 90), 0) AS kg_31_90,
       coalesce(sum(qty_kg) FILTER (WHERE age_days BETWEEN 91 AND 240), 0) AS kg_91_240,
       coalesce(sum(qty_kg) FILTER (WHERE age_days > 240), 0) AS kg_over_240,
       coalesce(sum(qty_kg) FILTER (WHERE non_moving_flag), 0) AS kg_non_moving
  FROM stock_position GROUP BY pool, item_id, item_name;

-- Things someone has to act on. The WhatsApp and email sender will read this same list.
CREATE VIEW store_alerts AS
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
  FROM stock_mismatches;

GRANT SELECT ON stock_valuation, stock_value_from_movements, stock_ageing, store_alerts TO rc_app, rc_report;

-- migrate:down
-- Forward-only.
