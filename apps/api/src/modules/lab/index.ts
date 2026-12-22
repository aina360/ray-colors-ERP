// The Lab module: QC requests from the first sample to the locked report (docs/lab-design.md).
// Readings are private until the Lab Incharge locks the report, so every list that shows one is personal:
// the database leaves out what this person may not see.
import { z } from "zod";
import { action, id, optId, optKg, optText, text, type ApiModule } from "../../module.ts";

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : (v ?? null));
const reading = z.preprocess(blankToNull, z.string().trim().regex(/^-?\d{1,9}(\.\d{1,4})?$/, "Enter a number with at most 4 decimals").nullable());
const verdict = z.preprocess(blankToNull, z.enum(["pass", "fail"]).nullable()).transform((v) => (v === null ? null : v === "pass"));
const minutes = z.string().trim().regex(/^\d{1,4}$/, "Enter whole minutes");
const optBatch = z.preprocess(blankToNull, z.string().trim().regex(/^0?[1-9]\d?$/, "Enter the batch as 1, 2, 3 …").nullable());

const OPEN = "('received', 'allocated', 'testing', 'review')";

export const lab: ApiModule = {
  code: "lab",
  actions: {
    "save-test": action(
      z.object({ id: optId, name: text, kind: z.enum(["number", "judged"]), unit: optText, method: optText, testMinutes: minutes, cleanMinutes: minutes, operators: z.array(id), active: z.boolean() }),
      "SELECT save_lab_test($1, $2, $3, $4, $5, $6, $7, $8, $9) AS result",
      (i) => [i.id, i.name, i.kind, i.unit, i.method, i.testMinutes, i.cleanMinutes, i.operators, i.active],
    ),
    "save-spec": action(
      z.object({ itemId: id, testId: id, type: z.enum(["target", "range", "max", "min", "report", "judged"]), a: reading, b: reading, expected: optText, condition: optText, dosage: optText, active: z.boolean() }),
      "SELECT save_lab_spec($1, $2, $3, $4, $5, $6, $7, $8, $9) AS result",
      (i) => [i.itemId, i.testId, i.type, i.a, i.b, i.expected, i.condition, i.dosage, i.active],
    ),
    "set-filler-free": action(
      z.object({ itemId: id, fillerFree: z.boolean() }),
      "SELECT set_filler_free($1, $2) AS result",
      (i) => [i.itemId, i.fillerFree],
    ),
    "raise-request": action(
      z.object({
        kind: z.enum(["production", "purchase", "store"]), stage: z.enum(["initial", "in_process", "final", "pre_shipment", "final_shipment", "check"]),
        workOrderId: optId, lotId: optId, itemId: optId, batchNo: optBatch, qtyKg: optKg, supplier: optText, reference: optText, remarks: optText,
      }),
      "SELECT raise_lab_request($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) AS result",
      (i) => [i.kind, i.stage, i.workOrderId, i.lotId, i.itemId, i.batchNo, i.qtyKg, i.supplier, i.reference, i.remarks],
    ),
    // Both of these take every test of a request at once. All are saved, or none.
    "allocate": action(
      z.object({ tests: z.array(z.object({ id, operatorId: id })).min(1, "Choose an operator for at least one test") }),
      "SELECT count(*)::int AS result FROM jsonb_to_recordset($1::jsonb) AS x(id bigint, operator_id bigint), LATERAL allocate_lab_test(x.id, x.operator_id)",
      (i) => [JSON.stringify(i.tests.map((t) => ({ id: t.id, operator_id: t.operatorId })))],
    ),
    "set-readings": action(
      z.object({ tests: z.array(z.object({ id, value: reading, ok: verdict })).min(1, "Enter at least one final reading") }),
      "SELECT count(*)::int AS result FROM jsonb_to_recordset($1::jsonb) AS x(id bigint, value numeric, ok boolean), LATERAL set_lab_reading(x.id, x.value, x.ok)",
      (i) => [JSON.stringify(i.tests)],
    ),
    "move": action(z.object({ id, up: z.boolean() }), "SELECT move_lab_test($1, $2) AS result", (i) => [i.id, i.up]),
    "add-test": action(z.object({ requestId: id, testId: id, condition: optText }), "SELECT add_lab_request_test($1, $2, $3) AS result", (i) => [i.requestId, i.testId, i.condition]),
    "drop-test": action(z.object({ id, reason: text }), "SELECT drop_lab_request_test($1, $2) AS result", (i) => [i.id, i.reason]),
    "start-test": action(z.object({ id }), "SELECT start_lab_test($1) AS result", (i) => [i.id]),
    "finish-test": action(z.object({ id, value: reading, ok: verdict, note: optText }), "SELECT finish_lab_test($1, $2, $3, $4) AS result", (i) => [i.id, i.value, i.ok, i.note]),
    "lock": action(z.object({ id, retainedAt: optText }), "SELECT lock_lab_report($1, $2) AS result", (i) => [i.id, i.retainedAt]),
    "correct-reading": action(z.object({ id, value: reading, ok: verdict, reason: text }), "SELECT correct_lab_reading($1, $2, $3, $4) AS result", (i) => [i.id, i.value, i.ok, i.reason]),
    "release": action(z.object({ id, reason: text }), "SELECT release_lab_request($1, $2) AS result", (i) => [i.id, i.reason]),
    "retest": action(z.object({ id, remarks: text }), "SELECT retest_lab_request($1, $2) AS result", (i) => [i.id, i.remarks]),
    "cancel": action(z.object({ id, reason: text }), "SELECT cancel_lab_request($1, $2) AS result", (i) => [i.id, i.reason]),
  },
  lists: {
    waiting: { personal: true, sql: `SELECT (SELECT count(*)::int FROM lab_requests WHERE status IN ('received', 'review')) AS to_decide,
          (SELECT count(*)::int FROM lab_tests_for_me() WHERE mine AND done_at IS NULL AND request_status IN ${OPEN}) AS mine` },
    "lab-requests": `SELECT * FROM lab_request_list ORDER BY (status IN ${OPEN}) DESC, id DESC LIMIT 500`,
    "request-tests": { personal: true, params: ["id"], sql: "SELECT * FROM lab_tests_for_me() WHERE request_id = $1 ORDER BY id" },
    "my-tests": { personal: true, sql: `SELECT * FROM lab_tests_for_me() WHERE mine AND (request_status IN ${OPEN} AND (done_at IS NULL OR finalised_at IS NULL)
          OR done_at > now() - interval '1 day') ORDER BY (done_at IS NOT NULL), seq, id` },
    "lab-queue": { personal: true, sql: `SELECT * FROM lab_tests_for_me() WHERE operator_id IS NOT NULL AND done_at IS NULL AND request_status IN ${OPEN} ORDER BY operator, seq, id` },
    "lab-tests": `SELECT t.*, coalesce((SELECT json_agg(json_build_object('id', u.id::text, 'name', u.name) ORDER BY u.name)
          FROM lab_test_operators o JOIN app_users u ON u.id = o.user_id WHERE o.test_id = t.id AND o.is_active AND u.is_active), '[]') AS operators,
          (SELECT count(*)::int FROM lab_specs s WHERE s.test_id = t.id AND s.is_active) AS used_by
          FROM lab_tests t ORDER BY t.is_active DESC, t.name`,
    "lab-operators": `SELECT u.id, u.name, p.position_name FROM app_users u JOIN positions p ON p.id = u.position_id
          WHERE u.is_active AND p.position_code IN ('LAB_OPERATOR', 'LAB_INCHARGE') ORDER BY p.position_code DESC, u.name`,
    "lab-specs": `SELECT s.*, t.name AS test, t.kind, t.unit, t.method, u.name AS changed_by_name FROM lab_specs s JOIN lab_tests t ON t.id = s.test_id
          JOIN app_users u ON u.id = s.changed_by WHERE s.is_active ORDER BY s.item_id, s.id`,
    "lab-items": `SELECT i.id, i.item_code, i.item_name, i.item_type, coalesce(f.filler_free, false) AS filler_free FROM items i
          LEFT JOIN lab_items f ON f.item_id = i.id WHERE i.is_active ORDER BY i.item_type, i.item_name`,
    // Lots being made, newest first, for a Production QC request.
    "lab-lots": `SELECT w.id, w.lot_no, w.wo_no, i.item_name, i.item_code, w.status FROM work_orders w JOIN items i ON i.id = w.product_id
          WHERE w.status <> 'cancelled' ORDER BY w.id DESC LIMIT 300`,
    // In Quarantine without a request: received before the item had parameters.
    "lab-quarantine": `SELECT DISTINCT l.id, l.lot_no, l.supplier_batch_no, i.item_name FROM stock_lots l JOIN items i ON i.id = l.item_id
          JOIN stock_locations s ON s.lot_id = l.id AND s.qty_kg > 0 WHERE l.pool = 'QUARANTINE'
          AND NOT EXISTS (SELECT 1 FROM lab_requests r WHERE r.lot_id = l.id AND r.stage = 'final_shipment' AND r.status <> 'cancelled') ORDER BY l.id DESC`,
    report: { params: ["id"], sql: "SELECT * FROM lab_request_list WHERE id = $1" },
  },
};
