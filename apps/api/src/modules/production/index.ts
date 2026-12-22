// The Work orders module: the sheet Ray Colors kept in Excel. Issuing and returning material stay
// with the store (store/issue-materials, store/return-material); this module makes and changes
// orders, records what came out of production, and shows the sheet.
import { z } from "zod";
import { action, id, kg, optBags, optDate, optKg, optText, text, type ApiModule } from "../../module.ts";

const signedKg = z.string().trim().regex(/^-?\d{1,11}(\.\d{1,3})?$/, "Enter kg with at most 3 decimals");
const optRework = z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? "0" : (v ?? "0")), kg);
const details = { plannedKg: kg, targetDate: optDate, reworkKg: optRework, productionNote: optText, packingNote: optText, remarks: optText };

const place = `JOIN stock_locations s ON s.id = o.to_location_id JOIN sub_locations b ON b.id = s.sub_location_id JOIN godowns g ON g.id = b.godown_id`;

export const production: ApiModule = {
  code: "production",
  actions: {
    "create-work-order": action(
      z.object({ productId: id, ...details }),
      "SELECT create_work_order($1, $2, $3, $4, $5, $6, $7) AS result",
      (i) => [i.productId, i.plannedKg, i.targetDate, i.reworkKg, i.productionNote, i.packingNote, i.remarks],
    ),
    "update-work-order": action(
      z.object({ workOrderId: id, ...details, reason: text }),
      "SELECT update_work_order($1, $2, $3, $4, $5, $6, $7, $8) AS result",
      (i) => [i.workOrderId, i.plannedKg, i.targetDate, i.reworkKg, i.productionNote, i.packingNote, i.remarks, i.reason],
    ),
    "adjust-work-order": action(
      z.object({ workOrderId: id, kg: signedKg, reason: text }),
      "SELECT adjust_work_order($1, $2, $3) AS result",
      (i) => [i.workOrderId, i.kg, i.reason],
    ),
    "record-output": action(
      z.object({ workOrderId: id, note: optText, lines: z.array(z.object({
        pool: z.enum(["FG", "WASHING", "SCRAP", "REUSABLE", "CHIPS", "OFF_BATCH"]), kg, bags: optBags, loose_kg: optKg, sub_location_id: id,
      })).min(1, "Enter at least one line").max(20) }),
      "SELECT record_work_order_output($1, $2, $3) AS result",
      (i) => [i.workOrderId, JSON.stringify(i.lines), i.note],
    ),
  },
  lists: {
    waiting: `SELECT count(*) FILTER (WHERE status = 'open' AND target_date < (now() AT TIME ZONE 'Asia/Kolkata')::date AND final_pending_kg > 0)::int AS late
          FROM work_order_register`,
    register: `SELECT r.*, r.target_date::text AS target_date, u.name AS created_by_name, q.qc AS lab_qc
          FROM work_order_register r JOIN app_users u ON u.id = r.created_by LEFT JOIN lab_lot_status q ON q.work_order_id = r.id ORDER BY r.id DESC LIMIT 1000`,
    outputs: `SELECT o.movement_id, o.work_order_id, o.wo_no, o.lot_no, o.pool, o.qty_kg, o.bags, o.reason, o.moved_at, u.name AS recorded_by,
          g.godown_name, b.name AS bay FROM work_order_outputs o ${place} JOIN app_users u ON u.id = o.user_id ORDER BY o.movement_id DESC LIMIT 500`,
    changes: `SELECT c.id, c.work_order_id, c.field, c.old_value, c.new_value, c.reason, c.changed_at, u.name AS changed_by
          FROM work_order_changes c JOIN app_users u ON u.id = c.changed_by ORDER BY c.id DESC LIMIT 500`,
    card: { sql: `SELECT r.*, r.target_date::text AS target_date, u.name AS created_by_name
          FROM work_order_register r JOIN app_users u ON u.id = r.created_by WHERE r.id = $1`, params: ["id"] },
    "card-issues": { sql: `SELECT x.issue_id, x.lot_no, x.pool, i.item_name, i.item_code, x.issued_at, u.name AS issued_by, x.issued_kg, x.returned_kg, x.net_kg
          FROM work_order_usage x JOIN items i ON i.id = x.item_id JOIN app_users u ON u.id = x.issued_by WHERE x.work_order_id = $1 ORDER BY x.issue_id`, params: ["id"] },
    "card-outputs": { sql: `SELECT o.movement_id, o.pool, o.qty_kg, o.bags, o.reason, o.moved_at, u.name AS recorded_by, g.godown_name, b.name AS bay
          FROM work_order_outputs o ${place} JOIN app_users u ON u.id = o.user_id WHERE o.work_order_id = $1 ORDER BY o.movement_id`, params: ["id"] },
    "card-changes": { sql: `SELECT c.id, c.field, c.old_value, c.new_value, c.reason, c.changed_at, u.name AS changed_by
          FROM work_order_changes c JOIN app_users u ON u.id = c.changed_by WHERE c.work_order_id = $1 ORDER BY c.id`, params: ["id"] },
  },
};
