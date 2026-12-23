// The Sales module: parties, sales orders and dispatches, from Ray Colors' dispatch design.
// Each change is one database function, which checks who may do it. Stock leaves Store only
// when Dispatch loads the vehicle (load_dispatch), through the store's own contract.
import { z } from "zod";
import { action, id, kg, optBags, optDate, optKg, optText, text, type ApiModule } from "../../module.ts";

const signedKg = z.string().trim().regex(/^-?\d{1,11}(\.\d{1,3})?$/, "Enter kg, or a minus figure to take off, with at most 3 decimals");
const optGstin = z.preprocess((v) => (typeof v === "string" ? v.trim().toUpperCase() || null : (v ?? null)),
  z.string().regex(/^[0-9]{2}[0-9A-Z]{13}$/, "A GSTIN is 15 letters and digits, starting with the 2-digit state code").nullable());
const party = { name: text, gstin: optGstin, state: text, city: optText, contactName: optText, phone: optText, address: optText, pincode: optText, pan: optText };

// One row per dispatch, with its order, party and how far it has gone.
const DISPATCHES = `SELECT d.id, d.dispatch_no, d.status, d.planned_kg, d.planned_date::text, d.transporter, d.note, d.godown_id, g.godown_name AS unit, g.has_guard,
          o.id AS sales_order_id, o.so_no, p.name AS party, p.city, i.id AS item_id, i.item_code, i.item_name, x.loaded_kg, x.loaded_bags,
          d.vehicle_no, d.driver_name, d.driver_phone, d.lr_no, d.invoice_no, d.invoice_date::text, d.eway_bill_no, d.gate_pass_no, d.gate_note,
          d.cancel_reason, up.name AS planned_by, d.planned_at, ul.name AS loaded_by, d.loaded_at, ui.name AS invoiced_by, d.invoiced_at,
          ug.name AS let_out_by, d.gone_at, ((now() AT TIME ZONE 'Asia/Kolkata')::date - d.planned_date) AS days_over
          FROM dispatches d JOIN sales_orders o ON o.id = d.sales_order_id JOIN parties p ON p.id = o.party_id JOIN items i ON i.id = o.item_id
          JOIN godowns g ON g.id = d.godown_id JOIN dispatch_loaded x ON x.dispatch_id = d.id JOIN app_users up ON up.id = d.planned_by
          LEFT JOIN app_users ul ON ul.id = d.loaded_by LEFT JOIN app_users ui ON ui.id = d.invoiced_by LEFT JOIN app_users ug ON ug.id = d.gone_by`;

export const sales: ApiModule = {
  code: "sales",
  actions: {
    "add-party": action(
      z.object(party),
      "INSERT INTO parties (name, gstin, state, city, contact_name, phone, address, pincode, pan) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id AS result",
      (i) => [i.name, i.gstin, i.state, i.city, i.contactName, i.phone, i.address, i.pincode, i.pan],
    ),
    "edit-party": action(
      z.object({ id, ...party, active: z.boolean() }),
      "UPDATE parties SET name = $2, gstin = $3, state = $4, city = $5, contact_name = $6, phone = $7, is_active = $8, address = $9, pincode = $10, pan = $11 WHERE id = $1 RETURNING id AS result",
      (i) => [i.id, i.name, i.gstin, i.state, i.city, i.contactName, i.phone, i.active, i.address, i.pincode, i.pan],
    ),
    "create-order": action(
      z.object({ partyId: id, itemId: id, qtyKg: kg, poNo: optText, poDate: optDate, transporter: optText, terms: optText, dispatchBy: optDate, remarks: optText }),
      "SELECT create_sales_order($1, $2, $3, $4, $5, $6, $7, $8, $9) AS result",
      (i) => [i.partyId, i.itemId, i.qtyKg, i.poNo, i.poDate, i.transporter, i.terms, i.dispatchBy, i.remarks],
    ),
    "adjust-order": action(
      z.object({ orderId: id, kg: signedKg, reason: text }),
      "SELECT adjust_sales_order($1, $2, $3) AS result",
      (i) => [i.orderId, i.kg, i.reason],
    ),
    "close-order": action(
      z.object({ orderId: id, reason: text }),
      "SELECT close_sales_order($1, $2) AS result",
      (i) => [i.orderId, i.reason],
    ),
    "plan-dispatch": action(
      z.object({ orderId: id, godownId: id, kg, plannedDate: z.iso.date("Enter a date"), transporter: optText, note: optText }),
      "SELECT plan_dispatch($1, $2, $3, $4, $5, $6) AS result",
      (i) => [i.orderId, i.godownId, i.kg, i.plannedDate, i.transporter, i.note],
    ),
    "cancel-dispatch": action(
      z.object({ dispatchId: id, reason: text }),
      "SELECT cancel_dispatch($1, $2) AS result",
      (i) => [i.dispatchId, i.reason],
    ),
    "change-unit": action(
      z.object({ dispatchId: id, godownId: id, reason: text }),
      "SELECT change_dispatch_unit($1, $2, $3) AS result",
      (i) => [i.dispatchId, i.godownId, i.reason],
    ),
    "load-dispatch": action(
      z.object({
        dispatchId: id, vehicleNo: text, driverName: optText, driverPhone: optText, lrNo: optText,
        lines: z.array(z.object({ locationId: id, kg, bags: optBags, looseKg: optKg })).min(1, "Enter kg for at least one lot"),
      }),
      "SELECT load_dispatch($1, $2, $3, $4, $5, $6) AS result",
      (i) => [i.dispatchId, JSON.stringify(i.lines.map((l) => ({ location_id: l.locationId, kg: l.kg, bags: l.bags, loose_kg: l.looseKg }))),
        i.vehicleNo, i.driverName, i.driverPhone, i.lrNo],
    ),
    "invoice-dispatch": action(
      z.object({ dispatchId: id, invoiceNo: text, invoiceDate: optDate, ewayBillNo: optText }),
      "SELECT invoice_dispatch($1, $2, $3, $4) AS result",
      (i) => [i.dispatchId, i.invoiceNo, i.invoiceDate, i.ewayBillNo],
    ),
    "let-out": action(
      z.object({ dispatchId: id, vehicleNo: text, note: optText }),
      "SELECT let_out_dispatch($1, $2, $3) AS result",
      (i) => [i.dispatchId, i.vehicleNo, i.note],
    ),
  },
  lists: {
    // How many things wait on each screen, for the counts beside the menu.
    waiting: `SELECT (SELECT count(*)::int FROM sales_alerts WHERE kind = 'order_late') AS late,
          (SELECT count(*)::int FROM dispatches WHERE status = 'planned') AS to_load,
          (SELECT count(*)::int FROM dispatches WHERE status = 'loaded') AS to_invoice,
          (SELECT count(*)::int FROM dispatches WHERE status = 'invoiced') AS at_gate`,
    orders: `SELECT b.*, b.order_date::text, b.po_date::text, b.dispatch_by::text, u.name AS booked_by,
          ((now() AT TIME ZONE 'Asia/Kolkata')::date - b.dispatch_by) AS days_over,
          (SELECT coalesce(sum(free_kg), 0)::numeric(14,3) FROM item_stock s WHERE s.item_id = b.item_id AND s.pool = 'FG') AS free_fg_kg
          FROM sales_order_book b JOIN app_users u ON u.id = b.created_by ORDER BY (b.status = 'open') DESC, b.id DESC LIMIT 500`,
    adjustments: `SELECT a.id, a.sales_order_id, a.kg, a.reason, u.name AS adjusted_by, a.adjusted_at
          FROM sales_order_adjustments a JOIN app_users u ON u.id = a.adjusted_by ORDER BY a.id`,
    dispatches: `${DISPATCHES} ORDER BY CASE d.status WHEN 'planned' THEN 0 WHEN 'loaded' THEN 1 WHEN 'invoiced' THEN 2 ELSE 3 END, d.planned_date, d.id DESC LIMIT 500`,
    "dispatch-lines": `SELECT l.id, l.dispatch_id, lo.lot_no, l.kg, l.bags, l.is_reversed, g.godown_name || ' / ' || b.name AS spot
          FROM dispatch_lines l JOIN stock_lots lo ON lo.id = l.lot_id JOIN stock_locations s ON s.id = l.location_id
          JOIN godowns g ON g.id = s.godown_id JOIN sub_locations b ON b.id = s.sub_location_id ORDER BY l.id`,
    // Finished goods where they sit, oldest first, for loading.
    "fg-stock": `SELECT s.*, s.origin_date::text AS origin_date, q.qc AS lab_qc FROM stock_position s JOIN stock_lots l ON l.id = s.lot_id
          LEFT JOIN lab_lot_status q ON q.work_order_id = l.source_work_order_id WHERE s.pool = 'FG' AND s.qty_kg > 0
          ORDER BY s.non_moving_flag DESC, s.origin_date, s.location_id`,
    parties: "SELECT id, name, city, state FROM parties WHERE is_active ORDER BY name",
    // What Sales noted about a party is private, and shows only in the CRM.
    "all-parties": `SELECT p.id, p.name, p.gstin, p.pan, p.state, p.city, p.address, p.pincode, p.contact_name, p.phone, p.is_active, (SELECT count(*)::int FROM sales_orders o WHERE o.party_id = p.id) AS orders,
          (SELECT count(*)::int FROM sales_orders o WHERE o.party_id = p.id AND o.status = 'open') AS open_orders
          FROM parties p ORDER BY p.is_active DESC, p.name`,
    products: "SELECT id, item_code, item_name, standard_pack_kg FROM items WHERE item_type = 'FG' AND is_active ORDER BY item_name",
    units: "SELECT id, godown_name FROM godowns WHERE is_active ORDER BY id",
    "sales-alerts": "SELECT kind, ref, message, since FROM sales_alerts ORDER BY since",
    // The gate pass: one row per lot loaded, with the dispatch, party and unit on each.
    "gate-pass": { params: ["id"], sql: `SELECT x.*, p.gstin, p.state, p.contact_name, p.phone, g.site_address AS unit_address,
          l.id AS line_id, lo.lot_no, l.kg, l.bags, l.loose_kg, i.standard_pack_kg
          FROM (${DISPATCHES}) x JOIN sales_orders o ON o.id = x.sales_order_id JOIN parties p ON p.id = o.party_id JOIN godowns g ON g.id = x.godown_id
          JOIN items i ON i.id = x.item_id
          LEFT JOIN dispatch_lines l ON l.dispatch_id = x.id AND NOT l.is_reversed LEFT JOIN stock_lots lo ON lo.id = l.lot_id
          WHERE x.id = $1 ORDER BY l.id` },
  },
};
