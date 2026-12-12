// The Work orders module: the Excel sheet's columns, worked out from real movements.
import { afterAll, beforeAll, expect, test } from "vitest";
import { app, call, closePools, makeGodown, makeItem, makeUser, one, refused, stock } from "./helpers.js";

let incharge: string, fgIncharge: string, wrIncharge: string, prodHead: string;
let G: { id: string; bays: string[] };

beforeAll(async () => {
  [incharge, fgIncharge, wrIncharge, prodHead] = (await Promise.all(
    ["RM_INCHARGE", "FG_INCHARGE", "WR_INCHARGE", "PROD_HEAD"].map((p) => makeUser(p)),
  )) as [string, string, string, string];
  G = await makeGodown();
});
afterAll(async () => {
  const { rows } = await app.query("SELECT * FROM stock_mismatches");
  await closePools();
  expect(rows).toEqual([]);
});

const register = (wo: string) => one("SELECT * FROM work_order_register WHERE id = $1", wo);
const line = (pool: string, kg: string) => ({ pool, kg, sub_location_id: G.bays[0] });

test("a work order keeps the sheet's details, and only a head can make or change one", async () => {
  const fg = await makeItem("FG");
  await refused(call(incharge, "create_work_order", fg, "1000", "2027-01-31", "0", null, null, null), "RC007");
  await refused(call(prodHead, "create_work_order", await makeItem("RM"), "1000", null, "0", null, null, null), "RC008", /finished good/);
  const wo = await call(prodHead, "create_work_order", fg, "2000", "2027-01-31", "150", " Disperse well ", "25 kg bags, two labels", "");
  const r = await register(wo);
  expect(r).toMatchObject({ planned_kg: "2000.000", rework_kg: "150.000", production_note: "Disperse well", packing_note: "25 kg bags, two labels", remarks: null,
    completed_kg: "0.000", pending_kg: "2000.000", final_pending_kg: "2000.000", issued_kg: "0.000", difference_pct: null, status: "open" });
  expect(r.lot_no).toMatch(/^\d{5}$/);

  await refused(call(incharge, "update_work_order", wo, "2100", null, "0", null, null, null, "More wanted"), "RC007");
  await call(prodHead, "update_work_order", wo, "2100", "2027-02-05", "150", "Disperse well", "25 kg bags, two labels", "Urgent", "Customer asked for more");
  const { rows } = await app.query("SELECT field, old_value, new_value FROM work_order_changes WHERE work_order_id = $1 ORDER BY id", [wo]);
  expect(rows).toEqual([
    { field: "Quantity required", old_value: "2000.000", new_value: "2100.000" },
    { field: "Required by date", old_value: "2027-01-31", new_value: "2027-02-05" },
    { field: "Special remarks", old_value: null, new_value: "Urgent" },
  ]);
});

test("issued, produced, given back and the difference add up as on the sheet", async () => {
  const fg = await makeItem("FG");
  const wo = await call(prodHead, "create_work_order", fg, "1000", null, "0", null, null, null);
  await refused(call(fgIncharge, "record_work_order_output", wo, JSON.stringify([line("FG", "10")]), null), "RC008", /Issue the material first/);

  const rm = await stock({ by: incharge, bay: G.bays[0]!, kg: "900", cost: "100.0000" });
  const rework = await stock({ by: incharge, bay: G.bays[1]!, kg: "200", pool: "FG", item: fg, cost: "160.0000" });
  const washing = await stock({ by: incharge, bay: G.bays[1]!, kg: "100", pool: "WASHING", cost: "40.0000" });
  await call(incharge, "issue_material", wo, rm.location, "800", null, null, "Charge", null);
  await call(prodHead, "issue_material", wo, rework.location, "100", null, null, "Rework", null);
  await call(prodHead, "issue_material", wo, washing.location, "100", null, null, "Washing back in", null);

  // Each keeper records what reaches their own pool; Quarantine is never an output.
  await refused(call(wrIncharge, "record_work_order_output", wo, JSON.stringify([line("FG", "500")]), null), "RC007");
  await refused(call(prodHead, "record_work_order_output", wo, JSON.stringify([line("QUARANTINE", "5")]), null), "RC002");
  await call(fgIncharge, "record_work_order_output", wo, JSON.stringify([line("FG", "600")]), null);
  await call(fgIncharge, "record_work_order_output", wo, JSON.stringify([line("FG", "300")]), "Second shift");
  await call(wrIncharge, "record_work_order_output", wo, JSON.stringify([line("WASHING", "40"), line("REUSABLE", "20")]), null);
  await call(prodHead, "record_work_order_output", wo, JSON.stringify([line("SCRAP", "15")]), null);

  expect(await register(wo)).toMatchObject({
    completed_kg: "900.000", pending_kg: "100.000", final_pending_kg: "100.000",
    rm_issued_kg: "800.000", fg_issued_kg: "100.000", washing_issued_kg: "100.000", rejection_used_kg: "0.000", issued_kg: "1000.000",
    washing_given_kg: "40.000", scrap_added_kg: "15.000", reusable_given_kg: "20.000", given_kg: "75.000",
    difference_kg: "25.000", difference_pct: "2.50", issued_value: "100000.00", difference_value: "2500.00",
  });

  // Everything that came out carries the order's lot number and the average cost of what went in.
  const { rows } = await app.query(`SELECT l.pool, l.lot_no = w.lot_no AS same_no, l.cost_per_kg, sum(s.qty_kg) AS kg FROM stock_lots l
    JOIN work_orders w ON w.id = l.source_work_order_id JOIN stock_locations s ON s.lot_id = l.id WHERE w.id = $1 GROUP BY 1, 2, 3 ORDER BY 1`, [wo]);
  expect(rows).toEqual([
    { pool: "FG", same_no: true, cost_per_kg: "100.0000", kg: "900.000" },
    { pool: "REUSABLE", same_no: true, cost_per_kg: "100.0000", kg: "20.000" },
    { pool: "SCRAP", same_no: true, cost_per_kg: "100.0000", kg: "15.000" },
    { pool: "WASHING", same_no: true, cost_per_kg: "100.0000", kg: "40.000" },
  ]);

  // The last 100 kg will not be made: the head settles it, and it is logged.
  await refused(call(incharge, "adjust_work_order", wo, "100", "Short closed"), "RC007");
  await refused(call(prodHead, "adjust_work_order", wo, "100", " "), "RC008");
  await call(prodHead, "adjust_work_order", wo, "100", "Customer accepts 900 kg");
  expect(await register(wo)).toMatchObject({ adjustment_kg: "100.000", adjustment_reason: "Customer accepts 900 kg", final_pending_kg: "0.000" });

  // A wrong output is reversed while the order is open, and drops out of the sheet.
  const scrap = (await one("SELECT movement_id FROM work_order_outputs WHERE work_order_id = $1 AND pool = 'SCRAP'", wo)).movement_id;
  await call(prodHead, "reverse_movement", scrap, "Weighed twice");
  expect(await register(wo)).toMatchObject({ scrap_added_kg: "0.000", difference_kg: "40.000" });

  await call(prodHead, "end_work_order", wo, "closed", "Done");
  const last = (await one("SELECT movement_id FROM work_order_outputs WHERE work_order_id = $1 AND pool = 'REUSABLE'", wo)).movement_id;
  await refused(call(prodHead, "reverse_movement", last, "Too late"), "RC008", /no longer open/);
  await refused(call(fgIncharge, "record_work_order_output", wo, JSON.stringify([line("FG", "5")]), null), "RC008");
  await refused(call(prodHead, "adjust_work_order", wo, "0", "Reopen"), "RC008");
});
