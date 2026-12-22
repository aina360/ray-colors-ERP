// Every change the store module can make: one database function each, with its inputs checked first.
// There is no stock arithmetic here. The database decides; this file only passes the request on.
import { z } from "zod";
import { action, id, kg, optBags, optDate, optId, optKg, optRate, optText, rate, text, type Action } from "../../module.ts";

export const actions: Record<string, Action> = {
  // --- stock entering
  "add-opening-lines": action(
    z.object({ lines: z.array(z.object({
      item_code: text, pool: text, lot_no: optText, godown_code: text, bay_code: text, kg, bags: optBags, loose_kg: optKg,
      cost: rate, origin_date: z.iso.date("Enter a date"), supplier_batch_no: optText,
    })).min(1, "There are no rows to add").max(5000) }),
    "SELECT add_opening_lines($1) AS result",
    (i) => [JSON.stringify(i.lines)],
  ),
  "remove-opening-line": action(z.object({ lineId: id }), "SELECT remove_opening_line($1) AS result", (i) => [i.lineId]),
  "set-last-lot-no": action(
    z.object({ lastLotNo: z.string().trim().regex(/^\d{1,5}$/, "Enter up to 5 digits") }),
    "SELECT set_last_lot_no($1) AS result",
    (i) => [i.lastLotNo],
  ),
  "approve-opening-balance": action(z.object({}), "SELECT approve_opening_balance() AS result", () => []),
  "receive-goods": action(
    z.object({ supplier: text, poRef: optText, grnDate: optDate, lines: z.array(z.object({
      item_id: id, kg, bags: optBags, loose_kg: optKg, supplier_batch_no: text, sub_location_id: id, rate,
    })).min(1) }),
    "SELECT receive_goods($1, $2, $3, $4) AS result",
    (i) => [i.supplier, i.poRef, i.grnDate, JSON.stringify(i.lines)],
  ),
  "qc-decide": action(
    z.object({ locationId: id, decision: z.enum(["clear", "hold", "reject"]), kg: optKg, bags: optBags, looseKg: optKg, note: optText, toSubLocationId: optId }),
    "SELECT qc_decide($1, $2, $3, $4, $5, $6, $7) AS result",
    (i) => [i.locationId, i.decision, i.kg, i.bags, i.looseKg, i.note, i.toSubLocationId],
  ),
  "receive-customer-return": action(
    z.object({ party: text, itemId: id, fromLotNo: text, kg, bags: optBags, looseKg: optKg, subLocationId: id, reason: text, instructions: optText, costPerKg: optRate }),
    "SELECT receive_customer_return($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) AS result",
    (i) => [i.party, i.itemId, i.fromLotNo, i.kg, i.bags, i.looseKg, i.subLocationId, i.reason, i.instructions, i.costPerKg],
  ),
  "return-material": action(
    z.object({ issueId: id, kg, bags: optBags, looseKg: optKg, subLocationId: id, reason: text }),
    "SELECT return_material($1, $2, $3, $4, $5, $6) AS result",
    (i) => [i.issueId, i.kg, i.bags, i.looseKg, i.subLocationId, i.reason],
  ),

  // --- audits
  "create-audit-round": action(
    z.object({ samplePct: z.string().trim().regex(/^\d{1,2}(\.\d{1,2})?$/, "Enter a percentage"), headId: id }),
    "SELECT create_audit_round($1, $2) AS result",
    (i) => [i.samplePct, i.headId],
  ),
  "record-count": action(
    z.object({ auditItemId: id, bags: optBags, looseKg: optKg, kg: optKg }),
    "SELECT record_count($1, $2, $3, $4) AS result",
    (i) => [i.auditItemId, i.bags, i.looseKg, i.kg],
  ),
  "clear-audit-round": action(z.object({ roundId: id }), "SELECT clear_audit_round($1) AS result", (i) => [i.roundId]),

  // --- stock moving
  "add-lot-tag": action(
    z.object({ lotId: id, tagType: z.enum(["washing_category", "product"]), tagValue: text }),
    "SELECT add_lot_tag($1, $2, $3) AS result",
    (i) => [i.lotId, i.tagType, i.tagValue],
  ),
  "issue-materials": action(
    z.object({ workOrderId: id, reason: text, overrideReason: optText,
      lines: z.array(z.object({ location_id: id, kg, bags: optBags, loose_kg: optKg })).min(1, "Enter kg for at least one location") }),
    "SELECT issue_materials($1, $2, $3, $4) AS result",
    (i) => [i.workOrderId, JSON.stringify(i.lines), i.reason, i.overrideReason],
  ),
  "post-movement": action(
    z.object({ locationId: id, toPlace: text, docType: text, kg, bags: optBags, looseKg: optKg, reason: text, docRef: optText, toSubLocationId: optId }),
    "SELECT post_movement($1, $2, $3, $4, $5, $6, $7, $8, $9) AS result",
    (i) => [i.locationId, i.toPlace, i.kg, i.bags, i.looseKg, i.reason, i.docType, i.docRef, i.toSubLocationId],
  ),
  "send-transfer": action(
    z.object({ fromGodownId: id, toGodownId: id, vehicleNo: optText, reason: text, lines: z.array(z.object({ locationId: id, destSubLocationId: id, kg, bags: optBags, looseKg: optKg })).min(1) }),
    "SELECT send_transfer($1, $2, $3, $4, $5) AS result",
    (i) => [i.fromGodownId, i.toGodownId, i.vehicleNo,
      JSON.stringify(i.lines.map((l) => ({ location_id: l.locationId, dest_sub_location_id: l.destSubLocationId, kg: l.kg, bags: l.bags, loose_kg: l.looseKg }))), i.reason],
  ),
  "receive-transfer": action(
    z.object({ transferId: id, lineId: id, kg, bags: optBags, looseKg: optKg, note: optText }),
    "SELECT receive_transfer($1, $2) AS result",
    (i) => [i.transferId, JSON.stringify([{ line_id: i.lineId, kg: i.kg, bags: i.bags, loose_kg: i.looseKg, note: i.note }])],
  ),
  // --- out and back: job work and returnables
  "send-outward": action(
    z.object({
      kind: z.enum(["job_work", "returnable"]), jobWorkerId: optId, party: optText, challanNo: optText, poNo: optText, purpose: text,
      dispatchVia: optText, vehicleNo: optText, expectedBack: z.iso.date("Enter a date"),
      lines: z.array(z.object({ locationId: id, kg, bags: optBags, looseKg: optKg, hsn: optText, value: optRate })).min(1, "Enter kg for at least one lot"),
    }),
    "SELECT send_outward($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) AS result",
    (i) => [i.kind, i.jobWorkerId, i.party, i.challanNo, i.poNo, i.purpose, i.dispatchVia, i.vehicleNo, i.expectedBack,
      JSON.stringify(i.lines.map((l) => ({ location_id: l.locationId, kg: l.kg, bags: l.bags, loose_kg: l.looseKg, hsn: l.hsn, value: l.value })))],
  ),
  "receive-outward": action(
    z.object({ lineId: id, kg: optKg, bags: optBags, looseKg: optKg, subLocationId: optId, theirChallanNo: optText, lossKg: optKg, note: optText }),
    "SELECT receive_outward($1, $2, $3, $4, $5, $6, $7, $8) AS result",
    (i) => [i.lineId, i.kg, i.bags, i.looseKg, i.subLocationId, i.theirChallanNo, i.lossKg, i.note],
  ),
  "close-outward": action(
    z.object({ outwardId: id, note: text }),
    "SELECT close_outward($1, $2) AS result",
    (i) => [i.outwardId, i.note],
  ),
  "create-work-order": action(
    z.object({ productId: id, plannedKg: kg, targetDate: optDate }),
    "SELECT create_work_order($1, $2, $3) AS result",
    (i) => [i.productId, i.plannedKg, i.targetDate],
  ),
  "end-work-order": action(
    z.object({ workOrderId: id, status: z.enum(["closed", "cancelled"]), reason: text }),
    "SELECT end_work_order($1, $2, $3) AS result",
    (i) => [i.workOrderId, i.status, i.reason],
  ),
  reserve: action(
    z.object({ workOrderId: id, itemId: id, kg }),
    "SELECT reserve($1, $2, $3) AS result",
    (i) => [i.workOrderId, i.itemId, i.kg],
  ),
  "raise-correction": action(
    z.object({ lotId: id, subLocationId: id, actualKg: kg, actualBags: optBags, actualLooseKg: optKg, finding: text, auditItemId: optId }),
    "SELECT raise_correction($1, $2, $3, $4, $5, $6, $7) AS result",
    (i) => [i.lotId, i.subLocationId, i.actualKg, i.actualBags, i.actualLooseKg, i.finding, i.auditItemId],
  ),
  "approve-correction": action(z.object({ correctionId: id }), "SELECT approve_correction($1) AS result", (i) => [i.correctionId]),
  "reject-correction": action(
    z.object({ correctionId: id, note: text }),
    "SELECT reject_correction($1, $2) AS result",
    (i) => [i.correctionId, i.note],
  ),
  "reverse-movement": action(
    z.object({ movementId: id, reason: text }),
    "SELECT reverse_movement($1, $2) AS result",
    (i) => [i.movementId, i.reason],
  ),
};
