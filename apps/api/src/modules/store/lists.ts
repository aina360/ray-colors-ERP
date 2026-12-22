// Read-only lists behind the store screens. Balances come from the database as they are, never summed here.
import type { List } from "../../module.ts";

export const lists: Record<string, List> = {
  // One row: how many things wait on each screen.
  waiting: `SELECT (SELECT count(*)::int FROM stock_position WHERE pool = 'QUARANTINE') AS qc,
          (SELECT count(*)::int FROM in_transit_stock) AS transfers,
          (SELECT count(*)::int FROM corrections WHERE status IN ('pending', 'head_approved')) AS corrections,
          (SELECT count(*)::int FROM audit_rounds WHERE status = 'open') AS audits,
          (SELECT count(DISTINCT outward_id)::int FROM outward_balances WHERE away_kg > 0 AND expected_back < (now() AT TIME ZONE 'Asia/Kolkata')::date) AS overdue`,
  "opening-status": `SELECT o.status, o.approved_at, u.name AS approved_by, (SELECT last_number FROM lot_counters WHERE series = 'production') AS last_lot_no,
          (SELECT coalesce(sum(kg), 0)::numeric(14,3) FROM opening_balance_lines WHERE removed_at IS NULL) AS total_kg,
          (SELECT coalesce(sum(kg * cost_per_kg), 0)::numeric(20,2) FROM opening_balance_lines WHERE removed_at IS NULL) AS total_value,
          (SELECT count(*)::int FROM opening_balance_lines WHERE removed_at IS NULL) AS line_count
          FROM opening_balance o LEFT JOIN app_users u ON u.id = o.approved_by`,
  "opening-lines": `SELECT l.id, l.lot_no, l.pool, i.item_code, i.item_name, g.godown_name, b.name AS bay, l.kg, l.bag_count, l.cost_per_kg, l.origin_date::text, l.supplier_batch_no, u.name AS entered_by
          FROM opening_balance_lines l JOIN items i ON i.id = l.item_id JOIN sub_locations b ON b.id = l.sub_location_id JOIN godowns g ON g.id = b.godown_id
          JOIN app_users u ON u.id = l.entered_by WHERE l.removed_at IS NULL ORDER BY l.id`,
  "goods-inward": `SELECT gl.id, g.grn_no, g.grn_date::text, g.supplier, g.po_ref, u.name AS received_by, i.item_name, l.lot_no, gl.supplier_batch_no, gl.landed_rate_per_kg,
          gl.kg_received, gl.kg_cleared, gl.kg_held, gl.kg_rejected, gl.is_reversed
          FROM goods_inward_lines gl JOIN goods_inward g ON g.id = gl.goods_inward_id JOIN items i ON i.id = gl.item_id
          JOIN stock_lots l ON l.id = gl.lot_id JOIN app_users u ON u.id = g.received_by ORDER BY gl.id DESC LIMIT 200`,
  "qc-waiting": `SELECT s.*, s.origin_date::text AS origin_date, g.grn_no, g.supplier, d.note AS held_note, du.name AS held_by, lr.request_no AS lab_no, lr.status AS lab_status
          FROM stock_position s LEFT JOIN goods_inward_lines gl ON gl.lot_id = s.lot_id LEFT JOIN goods_inward g ON g.id = gl.goods_inward_id
          LEFT JOIN LATERAL (SELECT note, decided_by FROM qc_decisions q WHERE q.lot_id = s.lot_id AND q.decision = 'hold' ORDER BY q.id DESC LIMIT 1) d ON true
          LEFT JOIN app_users du ON du.id = d.decided_by
          LEFT JOIN LATERAL (SELECT request_no, status FROM lab_requests x WHERE x.lot_id = s.lot_id AND x.stage = 'final_shipment' AND x.status <> 'cancelled' ORDER BY x.id DESC LIMIT 1) lr ON true
          WHERE s.pool = 'QUARANTINE' ORDER BY s.origin_date, s.location_id`,
  "qc-decisions": `SELECT d.id, d.decided_at, d.decision, d.kg, d.note, l.lot_no, i.item_name, u.name AS decided_by,
          EXISTS (SELECT 1 FROM movements x WHERE x.reverses_movement_id = d.movement_id) AS is_reversed
          FROM qc_decisions d JOIN stock_lots l ON l.id = d.lot_id JOIN items i ON i.id = l.item_id JOIN app_users u ON u.id = d.decided_by
          ORDER BY d.id DESC LIMIT 100`,
  issues: `SELECT x.issue_id, x.work_order_id, w.wo_no, w.status, x.lot_id, x.lot_no, x.pool, i.item_name, x.issued_at, u.name AS issued_by, x.issued_kg, x.returned_kg, x.net_kg
          FROM work_order_usage x JOIN work_orders w ON w.id = x.work_order_id JOIN items i ON i.id = x.item_id JOIN app_users u ON u.id = x.issued_by
          ORDER BY x.issue_id DESC LIMIT 200`,
  challan: { params: ["id"], sql: `SELECT t.challan_no, t.challan_date::text, t.vehicle_no, t.status, us.name AS sent_by, m.position_name AS sent_by_position, t.sent_at,
          fg.godown_name AS from_godown, fg.site_address AS from_address, tg.godown_name AS to_godown, tg.site_address AS to_address,
          l.id AS line_id, l.status AS line_status, i.item_code, i.item_name, lo.lot_no, p.name AS pool, sb.name AS from_bay, b.name AS dest_bay, l.sent_kg, l.sent_bags, l.sent_loose_kg, m.reason,
          (SELECT sum(x.sent_kg) FROM transfer_lines x WHERE x.transfer_id = t.id AND x.status <> 'cancelled') AS total_kg,
          (SELECT sum(x.sent_bags)::int FROM transfer_lines x WHERE x.transfer_id = t.id AND x.status <> 'cancelled') AS total_bags
          FROM transfers t JOIN transfer_lines l ON l.transfer_id = t.id JOIN godowns fg ON fg.id = t.from_godown_id JOIN godowns tg ON tg.id = t.to_godown_id
          JOIN app_users us ON us.id = t.sent_by JOIN stock_lots lo ON lo.id = l.lot_id JOIN items i ON i.id = lo.item_id JOIN places p ON p.code = lo.pool
          JOIN sub_locations b ON b.id = l.dest_sub_location_id JOIN (SELECT mv.*, po.position_name FROM movements mv JOIN positions po ON po.id = mv.position_id) m ON m.id = l.send_movement_id
          JOIN stock_locations sl ON sl.id = l.source_location_id JOIN sub_locations sb ON sb.id = sl.sub_location_id
          WHERE t.id::text = $1 ORDER BY l.id` },
  "audit-rounds": `SELECT r.id, r.round_no, r.sample_pct, r.status, r.snapshot_at, r.assigned_head_id, h.name AS head, c.name AS cleared_by, r.cleared_at,
          count(*)::int AS items, count(*) FILTER (WHERE s.counted_kg IS NOT NULL)::int AS counted, count(*) FILTER (WHERE s.is_resolved)::int AS resolved
          FROM audit_rounds r JOIN app_users h ON h.id = r.assigned_head_id LEFT JOIN app_users c ON c.id = r.cleared_by JOIN audit_item_status s ON s.round_id = r.id
          GROUP BY r.id, h.name, c.name ORDER BY r.id DESC LIMIT 50`,
  "audit-items": `SELECT s.id, s.round_id, s.item_id, s.pool, p.name AS pool_name, s.godown_id, g.godown_name, i.item_name, s.book_kg, s.moved_kg, s.counted_kg, s.counted_bags, s.gap_kg, s.tolerance_kg,
          s.is_mismatch, s.corrected_kg, s.remaining_gap_kg, s.is_resolved
          FROM audit_item_status s JOIN items i ON i.id = s.item_id JOIN godowns g ON g.id = s.godown_id JOIN places p ON p.code = s.pool
          WHERE s.round_id IN (SELECT id FROM audit_rounds ORDER BY id DESC LIMIT 50) ORDER BY p.sort_order, i.item_name, g.id`,
  "trace-back": { params: ["lot"], sql: "SELECT t.*, t.grn_date::text AS grn_date FROM trace_back($1) t" },
  "trace-forward": { params: ["lot"], sql: "SELECT * FROM trace_forward($1)" },
  "lot-ledger": { params: ["lot"], sql: "SELECT * FROM lot_ledger($1)" },
  valuation: `SELECT v.pool, p.name AS pool_name, coalesce(g.godown_name, v.outside) AS place, v.kg::numeric(14,3), v.value::numeric(20,2),
          sum(v.kg) OVER ()::numeric(14,3) AS all_kg, sum(v.value) OVER ()::numeric(20,2) AS all_value,
          sum(v.value) OVER () = (SELECT value FROM stock_value_from_movements) AS agrees
          FROM stock_valuation v JOIN places p ON p.code = v.pool LEFT JOIN godowns g ON g.id = v.godown_id ORDER BY p.sort_order, g.id NULLS LAST`,
  ageing: `SELECT a.*, p.name AS pool_name FROM stock_ageing a JOIN places p ON p.code = a.pool ORDER BY p.sort_order, a.kg_over_240 DESC, a.item_name`,
  differences: `SELECT d.item_id || d.pool || d.godown_id || '-' || d.raised_position_id AS key, i.item_name, p.name AS pool_name, g.godown_name, po.position_name, d.corrections::int, d.found_kg, d.lost_kg, d.net_kg
          FROM difference_register d JOIN items i ON i.id = d.item_id JOIN places p ON p.code = d.pool JOIN godowns g ON g.id = d.godown_id
          JOIN positions po ON po.id = d.raised_position_id ORDER BY d.lost_kg DESC, i.item_name`,
  "in-transit": `SELECT t.line_id, t.challan_no, i.item_name, t.lot_no, fg.godown_name AS from_godown, tg.godown_name AS to_godown, t.in_transit_kg, t.sent_at,
          floor(extract(epoch FROM now() - t.sent_at) / 3600)::int AS hours
          FROM in_transit_stock t JOIN items i ON i.id = t.item_id JOIN godowns fg ON fg.id = t.from_godown_id JOIN godowns tg ON tg.id = t.to_godown_id ORDER BY t.sent_at`,
  overrides: `SELECT r.item_id || '-' || o.issued_to_ref || '-' || r.holder_ref AS key, i.item_name, o.issued_to_ref, r.holder_ref AS taken_from, count(*)::int AS times, max(m.moved_at) AS last_at,
          string_agg(DISTINCT o.reason, '; ') AS reasons
          FROM reservation_overrides o JOIN reservations r ON r.id = o.reservation_id JOIN movements m ON m.id = o.movement_id JOIN items i ON i.id = r.item_id
          GROUP BY r.item_id, i.item_name, o.issued_to_ref, r.holder_ref ORDER BY times DESC, last_at DESC`,
  alerts: "SELECT kind, ref, message, since FROM store_alerts ORDER BY since",
  // Out and back, one row per line. "days_over" is how late it is; negative means days left.
  outwards: `SELECT b.line_id, b.outward_id, b.outward_no, b.kind, b.outward_date::text, b.party, b.challan_no, b.po_no, b.purpose, b.dispatch_via, b.vehicle_no,
          b.expected_back::text, b.closed_at, b.close_note, b.lot_no, b.pool, i.item_code, i.item_name, b.hsn_code, b.value_rs,
          b.sent_kg, b.received_kg, b.loss_kg, b.written_off_kg, b.away_kg, w.gstin, w.state, u.name AS sent_by,
          sg.godown_name || ' / ' || sb.name AS from_spot,
          ((now() AT TIME ZONE 'Asia/Kolkata')::date - b.expected_back) AS days_over
          FROM outward_balances b JOIN items i ON i.id = b.item_id JOIN app_users u ON u.id = b.sent_by
          LEFT JOIN job_workers w ON w.id = b.job_worker_id
          JOIN stock_locations s ON s.id = b.source_location_id JOIN godowns sg ON sg.id = s.godown_id JOIN sub_locations sb ON sb.id = s.sub_location_id
          ORDER BY (b.away_kg > 0) DESC, b.outward_id DESC, b.line_id LIMIT 500`,
  "outward-receipts": `SELECT r.id, ol.outward_id, r.outward_line_id AS line_id, r.kind, r.kg, r.received_date::text, r.their_challan_no, r.note, u.name AS entered_by, r.is_reversed
          FROM outward_receipts r JOIN outward_lines ol ON ol.id = r.outward_line_id JOIN app_users u ON u.id = r.entered_by ORDER BY r.id`,
  "job-workers": "SELECT id, name, gstin, state FROM job_workers WHERE is_active ORDER BY name",
  // ITC-04: what went to job workers and what came back, by date.
  itc04: `SELECT row_number() OVER (ORDER BY on_date, outward_no, array_position(ARRAY['sent', 'received', 'process loss', 'written off'], direction))::int AS key, direction, on_date::text, outward_no, challan_no, their_challan_no,
          job_worker, gstin, state, item_code, item_name, hsn_code, lot_no, kg, value_rs, process FROM itc04_register ORDER BY on_date, outward_no, array_position(ARRAY['sent', 'received', 'process loss', 'written off'], direction)`,
  reorder: "SELECT * FROM item_reorder ORDER BY needs_reorder DESC, item_name",
  // "Used in lot" and "quantity used", as on their Rejected Material sheet, come from the issues.
  "customer-returns": `SELECT r.id, r.return_no, r.return_date::text, r.party, i.item_code, i.item_name, r.from_lot_no, r.kg, r.reason, r.instructions, r.is_reversed,
          u.name AS received_by, g.godown_name || ' / ' || b.name AS spot,
          (SELECT coalesce(sum(x.net_kg), 0)::numeric(14,3) FROM work_order_usage x WHERE x.lot_id = r.lot_id) AS used_kg,
          (SELECT string_agg(DISTINCT w.lot_no, ', ') FROM work_order_usage x JOIN work_orders w ON w.id = x.work_order_id WHERE x.lot_id = r.lot_id AND x.net_kg > 0) AS used_in_lots
          FROM customer_returns r JOIN items i ON i.id = r.item_id JOIN app_users u ON u.id = r.received_by
          JOIN movements mv ON mv.id = r.movement_id JOIN stock_locations s ON s.id = mv.to_location_id
          JOIN godowns g ON g.id = s.godown_id JOIN sub_locations b ON b.id = s.sub_location_id
          ORDER BY r.id DESC LIMIT 200`,
  "washing-categories": "SELECT category_code, name FROM washing_categories WHERE is_active ORDER BY name",
  pools: `SELECT p.code, p.name, coalesce(x.total_kg, 0)::numeric(14,3) AS total_kg, coalesce(x.in_transit_kg, 0)::numeric(14,3) AS in_transit_kg
          FROM places p LEFT JOIN (SELECT pool, sum(total_kg) AS total_kg, sum(in_transit_kg) AS in_transit_kg FROM item_stock GROUP BY pool) x ON x.pool = p.code
          WHERE p.is_pool ORDER BY p.sort_order`,
  "item-stock": `SELECT s.item_id, s.pool, i.item_code, i.item_name, s.total_kg::numeric(14,3), s.reserved_kg::numeric(14,3), s.free_kg::numeric(14,3), s.in_transit_kg::numeric(14,3)
          FROM item_stock s JOIN items i ON i.id = s.item_id WHERE s.total_kg > 0 OR s.reserved_kg > 0 OR s.in_transit_kg > 0 ORDER BY i.item_name`,
  stock: `SELECT s.*, s.origin_date::text AS origin_date, (SELECT string_agg(tag_value, ', ' ORDER BY tag_value) FROM lot_tags t WHERE t.lot_id = s.lot_id) AS tags
          FROM stock_position s ORDER BY s.non_moving_flag DESC, s.origin_date, s.item_name, s.location_id`,
  places: `SELECT b.id, b.name, b.godown_id, g.godown_name FROM sub_locations b JOIN godowns g ON g.id = b.godown_id
          WHERE b.is_active AND g.is_active ORDER BY g.id, b.name`,
  routes: `SELECT r.from_place, r.to_place, r.doc_type, p.name, p.is_pool FROM pool_routes r JOIN places p ON p.code = r.to_place
          WHERE r.via IS NULL ORDER BY r.from_place, p.sort_order`,
  "work-orders": `SELECT w.id, w.wo_no, w.lot_no, i.item_name AS product, w.planned_kg, w.target_date::text, w.status, w.end_reason,
          (SELECT coalesce(sum(u.net_kg), 0)::numeric(14,3) FROM work_order_usage u WHERE u.work_order_id = w.id) AS issued_kg
          FROM work_orders w JOIN items i ON i.id = w.product_id ORDER BY w.id DESC LIMIT 200`,
  reservations: `SELECT r.*, r.target_date::text AS target_date, i.item_name, i.item_code FROM open_reservations r JOIN items i ON i.id = r.item_id ORDER BY r.reserved_at`,
  transfers: `SELECT t.id AS transfer_id, t.challan_no, t.vehicle_no, t.sent_at, us.name AS sent_by, fg.godown_name AS from_godown, tg.godown_name AS to_godown,
          l.id AS line_id, l.status, lo.lot_no, lo.pool, i.item_name, l.sent_kg, l.sent_bags, l.received_kg, l.variance_kg, l.variance_note, b.name AS dest_bay
          FROM transfer_lines l JOIN transfers t ON t.id = l.transfer_id JOIN godowns fg ON fg.id = t.from_godown_id JOIN godowns tg ON tg.id = t.to_godown_id
          JOIN stock_lots lo ON lo.id = l.lot_id JOIN items i ON i.id = lo.item_id JOIN sub_locations b ON b.id = l.dest_sub_location_id JOIN app_users us ON us.id = t.sent_by
          ORDER BY (l.status = 'in_transit') DESC, l.id DESC LIMIT 200`,
  corrections: `SELECT c.id, c.correction_no, c.status, c.source, c.audit_item_id, c.book_kg, c.actual_kg, c.difference_kg, c.book_bags, c.actual_bags, c.finding, c.raised_at, c.raised_by_head, c.raised_by AS raised_by_id,
          u.name AS raised_by, a.name AS approved_by, lo.lot_no, i.item_name, g.godown_name, b.name AS bay
          FROM corrections c JOIN app_users u ON u.id = c.raised_by LEFT JOIN app_users a ON a.id = c.approved_by
          JOIN stock_locations s ON s.id = c.location_id JOIN stock_lots lo ON lo.id = s.lot_id JOIN items i ON i.id = lo.item_id
          JOIN godowns g ON g.id = s.godown_id JOIN sub_locations b ON b.id = s.sub_location_id
          ORDER BY (c.status IN ('pending', 'head_approved')) DESC, c.id DESC LIMIT 200`,
  movements: `SELECT m.id, m.moved_at, i.item_name, lo.lot_no, fp.name AS from_place, tp.name AS to_place, m.qty_kg, m.bags, m.reason, m.doc_type, m.doc_ref,
          m.is_reversal, m.reverses_movement_id, r.id AS reversed_by, u.name AS user_name, p.position_name,
          fb.godown_name || ' / ' || fs.name AS from_spot, tb.godown_name || ' / ' || ts.name AS to_spot
          FROM movements m JOIN items i ON i.id = m.item_id JOIN stock_lots lo ON lo.id = m.lot_id
          JOIN places fp ON fp.code = m.from_place JOIN places tp ON tp.code = m.to_place
          JOIN app_users u ON u.id = m.user_id JOIN positions p ON p.id = m.position_id
          LEFT JOIN movements r ON r.reverses_movement_id = m.id
          LEFT JOIN stock_locations fl ON fl.id = m.from_location_id LEFT JOIN godowns fb ON fb.id = fl.godown_id LEFT JOIN sub_locations fs ON fs.id = fl.sub_location_id
          LEFT JOIN stock_locations tl ON tl.id = m.to_location_id LEFT JOIN godowns tb ON tb.id = tl.godown_id LEFT JOIN sub_locations ts ON ts.id = tl.sub_location_id
          ORDER BY m.id DESC LIMIT 200`,
};
