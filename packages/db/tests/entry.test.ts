// How stock enters and is followed: opening balance, goods inward, QC, returns, traceability, reports.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { app, call, closePools, kgAt, locationOf, makeGodown, makeItem, makeUser, makeWorkOrder, one, owner, refused, stock } from "./helpers.js";

let incharge: string, rmHead: string, prodHead: string, qcHead: string, mgmt: string, mgmt2: string, fgIncharge: string;
let G: { id: string; bays: string[] };

beforeAll(async () => {
  [incharge, rmHead, prodHead, qcHead, mgmt, mgmt2, fgIncharge] = (await Promise.all(
    ["RM_INCHARGE", "RM_HEAD", "PROD_HEAD", "QC_HEAD", "MANAGEMENT", "MANAGEMENT", "FG_INCHARGE"].map((p) => makeUser(p)),
  )) as [string, string, string, string, string, string, string];
  G = await makeGodown();
});
afterAll(async () => {
  const { rows } = await app.query("SELECT * FROM stock_mismatches");
  const v = await one("SELECT (SELECT coalesce(sum(value), 0) FROM stock_valuation) = (SELECT value FROM stock_value_from_movements) AS same");
  await closePools();
  expect(rows).toEqual([]);
  expect(v.same).toBe(true);
});

const code = async (table: string, col: string, id: string) => (await one(`SELECT ${col} AS c FROM ${table} WHERE id = $1`, id)).c as string;
let batchNo = 0;

/** One received lot, with what the tests need to find it again. */
async function receive(kg: string, o: { item?: string; rate?: string; by?: string; bags?: number; batch?: string } = {}) {
  const item = o.item ?? (await makeItem());
  const batch = o.batch ?? `SB-${++batchNo}`;
  const grn = await call(o.by ?? incharge, "receive_goods", "Test Supplier", "PO-9", null,
    [{ item_id: item, kg, bags: o.bags ?? null, loose_kg: null, supplier_batch_no: batch, sub_location_id: G.bays[0], rate: o.rate ?? "210.5000" }]);
  const line = await one("SELECT gl.*, l.lot_no FROM goods_inward_lines gl JOIN stock_lots l ON l.id = gl.lot_id WHERE goods_inward_id = $1", grn);
  return { grn, item, batch, line, lot: line.lot_id as string, lotNo: line.lot_no as string, location: await locationOf(line.lot_id, G.bays[0]!) };
}
const decide = (loc: string, decision: string, kg: string | null, note: string | null = null, by = qcHead) =>
  call(by, "qc_decide", loc, decision, kg, null, null, note, null);
const rmLocation = async (lotNo: string) =>
  (await one("SELECT s.id FROM stock_locations s JOIN stock_lots l ON l.id = s.lot_id WHERE l.lot_no = $1 AND l.pool = 'RM'", lotNo)).id as string;
const issue = (wo: string, loc: string, kg: string) => call(incharge, "issue_material", wo, loc, kg, null, null, "Charge", null);
const undo = (movement: string, by = rmHead) => call(by, "reverse_movement", movement, "Entered by mistake");

describe("goods inward", () => {
  test("a receipt makes one purchased lot per line, in Quarantine, and never in free stock", async () => {
    const r = await receive("5000");
    expect(r.line).toMatchObject({ kg_received: "5000.000", kg_held: "5000.000", kg_cleared: "0.000", bag_count: 200 });
    expect(await one("SELECT pool, origin, supplier_batch_no, cost_per_kg FROM stock_lots WHERE id = $1", r.lot))
      .toEqual({ pool: "QUARANTINE", origin: "purchased", supplier_batch_no: r.batch, cost_per_kg: "210.5000" });
    expect((await app.query("SELECT 1 FROM item_stock WHERE item_id = $1 AND pool = 'RM' AND total_kg > 0", [r.item])).rowCount).toBe(0);
  });

  test("supplier, batch, rate and custody are mandatory, and one bad line saves nothing", async () => {
    const item = await makeItem();
    const line = { item_id: item, kg: "100", bags: null, loose_kg: null, supplier_batch_no: "X", sub_location_id: G.bays[0], rate: "10" };
    const go = (supplier: string, lines: unknown[], by = incharge) => call(by, "receive_goods", supplier, null, null, lines);
    await refused(go(" ", [line]), "RC008");
    await refused(go("S", []), "RC008");
    await refused(go("S", [line, { ...line, rate: null }]), "RC008", /Line 2/);
    await refused(go("S", [line, { ...line, supplier_batch_no: " " }]), "RC008");
    await refused(go("S", [{ ...line, kg: "0" }]), "RC008");
    await refused(go("S", [line], fgIncharge), "RC007");
    expect((await app.query("SELECT 1 FROM stock_lots WHERE item_id = $1", [item])).rowCount).toBe(0);
  });

  test("a wrong receipt can be reversed, but not once QC has decided", async () => {
    const r = await receive("100");
    const d = await decide(r.location, "clear", "40");
    await refused(undo(r.line.movement_id), "RC008", /reverse the QC decision first/);
    await undo((await one("SELECT movement_id FROM qc_decisions WHERE id = $1", d)).movement_id);
    await undo(r.line.movement_id);
    expect(await one("SELECT is_reversed FROM goods_inward_lines WHERE lot_id = $1", r.lot)).toEqual({ is_reversed: true });
    expect(await kgAt(r.location)).toBe("0.000");
  });
});

describe("QC", () => {
  test("the guide's example: of 5,000 kg, 4,000 cleared, 600 held and 400 rejected", async () => {
    const r = await receive("5000");
    await decide(r.location, "clear", "4000");
    await decide(r.location, "reject", "400", "Shade off");
    await decide(r.location, "hold", null, "Moisture test tomorrow");
    expect(await one("SELECT kg_cleared, kg_held, kg_rejected FROM goods_inward_lines WHERE lot_id = $1", r.lot))
      .toEqual({ kg_cleared: "4000.000", kg_held: "600.000", kg_rejected: "400.000" });
    expect(await kgAt(await rmLocation(r.lotNo))).toBe("4000.000");
    expect(await kgAt(r.location)).toBe("600.000");
    // Cost, date and batch go with the cleared part.
    expect((await app.query("SELECT DISTINCT cost_per_kg, origin_date, supplier_batch_no FROM stock_lots WHERE lot_no = $1", [r.lotNo])).rowCount).toBe(1);
    await decide(r.location, "clear", "600");
    expect(await kgAt(await rmLocation(r.lotNo))).toBe("4600.000");
  });

  test("only QC decides, reasons are needed, and never more than is there", async () => {
    const r = await receive("100");
    for (const by of [incharge, rmHead, prodHead]) await refused(decide(r.location, "clear", "10", null, by), "RC007", /Only QC/);
    await decide(r.location, "hold", null, "Management may decide too", mgmt);
    await refused(decide(r.location, "reject", "10"), "RC008");
    await refused(decide(r.location, "hold", null), "RC008");
    await refused(decide(r.location, "maybe", "10", "x"), "RC008");
    await refused(decide(r.location, "clear", "101"), "RC001");
    const inRm = await stock({ by: rmHead, bay: G.bays[0]!, kg: "50" });
    await refused(decide(inRm.location, "clear", "10"), "RC008", /not in Quarantine/);
    // Not by the general movement screen either.
    await refused(call(qcHead, "post_movement", r.location, "RM", "10", null, null, "Skip QC", "qc"), "RC002");
  });

  test("two decisions at once cannot pass more than was received", async () => {
    const r = await receive("100");
    const res = await Promise.allSettled([decide(r.location, "clear", "60"), decide(r.location, "clear", "60")]);
    expect(res.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await one("SELECT kg_cleared FROM goods_inward_lines WHERE lot_id = $1", r.lot)).kg_cleared).toBe("60.000");
  });

  test("opening stock in Quarantine can be released too", async () => {
    const s = await stock({ by: rmHead, bay: G.bays[0]!, kg: "75", pool: "QUARANTINE" });
    await decide(s.location, "clear", "75");
    expect(await kgAt(s.location)).toBe("0.000");
  });
});

describe("material return", () => {
  async function issued(kg: string) {
    const s = await stock({ by: rmHead, bay: G.bays[0]!, kg: "500" });
    const wo = await makeWorkOrder(prodHead);
    const id = await issue(wo, s.location, kg);
    return { ...s, wo, issue: id as string };
  }
  const giveBack = (id: string, kg: string, by = incharge, bay = G.bays[1]!) => call(by, "return_material", id, kg, null, null, bay, "Not used");

  test("unused material goes back into the same lot, and net use falls", async () => {
    const i = await issued("200");
    await giveBack(i.issue, "50");
    expect(await kgAt(await locationOf(i.lot, G.bays[1]!))).toBe("50.000");
    expect(await one("SELECT issued_kg, returned_kg, net_kg FROM work_order_usage WHERE issue_id = $1", i.issue))
      .toEqual({ issued_kg: "200.000", returned_kg: "50.000", net_kg: "150.000" });
  });

  test("never more than is still out, even from two people at once", async () => {
    const i = await issued("100");
    await refused(giveBack(i.issue, "101"), "RC001", /Only 100\.000 kg/);
    const res = await Promise.allSettled([giveBack(i.issue, "60"), giveBack(i.issue, "60")]);
    expect(res.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    await refused(giveBack(i.issue, "10", fgIncharge), "RC007");
  });

  test("an issue with a return on it is reversed in the right order", async () => {
    const i = await issued("100");
    const ret = await giveBack(i.issue, "30");
    const issueMove = (await one("SELECT movement_id FROM material_issues WHERE id = $1", i.issue)).movement_id;
    await refused(undo(issueMove), "RC008", /reverse the return first/);
    await undo((await one("SELECT movement_id FROM material_returns WHERE id = $1", ret)).movement_id);
    await undo(issueMove);
    expect(await kgAt(i.location)).toBe("500.000");
    await refused(giveBack(i.issue, "10"), "RC008", /reversed/);
  });

  test("a closed work order takes no returns", async () => {
    const i = await issued("100");
    await call(prodHead, "end_work_order", i.wo, "closed", "Done");
    await refused(giveBack(i.issue, "10"), "RC008");
  });
});

describe("issuing from several locations", () => {
  test("posts one movement each with its own cost, or nothing at all", async () => {
    const item = await makeItem();
    const a = await stock({ by: rmHead, bay: G.bays[0]!, kg: "60", item, cost: "10.0000" });
    const b = await stock({ by: rmHead, bay: G.bays[1]!, kg: "40", item, cost: "12.0000" });
    const wo = await makeWorkOrder(prodHead);
    const go = (x: string, y: string) => call(incharge, "issue_materials", wo, [{ location_id: b.location, kg: y }, { location_id: a.location, kg: x }], "Charge", null);
    await refused(go("60", "41"), "RC001");
    expect([await kgAt(a.location), await kgAt(b.location)]).toEqual(["60.000", "40.000"]);
    expect(await go("60", "15")).toBe(2);
    const { rows } = await app.query("SELECT cost_per_kg, net_kg FROM work_order_usage WHERE work_order_id = $1 ORDER BY cost_per_kg", [wo]);
    expect(rows).toEqual([{ cost_per_kg: "10.0000", net_kg: "60.000" }, { cost_per_kg: "12.0000", net_kg: "15.000" }]);
    await refused(call(incharge, "issue_materials", wo, [], "Charge", null), "RC008");
  });
});

describe("traceability", () => {
  test("a finished lot leads back to both supplier batches through two stages, and a batch leads forward", async () => {
    const a = await receive("1000"), b = await receive("1000");
    await decide(a.location, "clear", "1000", "Passed");
    await decide(b.location, "clear", "1000");
    const [chipWo, fgWo] = [await makeWorkOrder(prodHead), await makeWorkOrder(prodHead)];
    const lotOf = async (wo: string) => (await one("SELECT lot_no FROM work_orders WHERE id = $1", wo)).lot_no as string;
    const [chipLot, fgLot] = [await lotOf(chipWo), await lotOf(fgWo)];

    // Stage one makes chips from batch a, stage two makes finished goods from the chips and batch b.
    await issue(chipWo, await rmLocation(a.lotNo), "400");
    const chips = await stock({ by: rmHead, bay: G.bays[0]!, kg: "390", pool: "CHIPS", item: await makeItem("CHIP"), lot: await made(chipWo, chipLot, "CHIPS", "CHIP") });
    await issue(fgWo, chips.location, "300");
    await issue(fgWo, await rmLocation(b.lotNo), "100");
    const product = (await one("SELECT product_id FROM work_orders WHERE id = $1", fgWo)).product_id;
    const fg = await stock({ by: rmHead, bay: G.bays[0]!, kg: "395", pool: "FG", item: product, lot: await made(fgWo, fgLot, "FG", "FG", product) });
    await call(fgIncharge, "post_movement", fg.location, "SAMPLE", "95", null, null, "Sample to party", "sample", "SMP-77");

    const back = (await app.query("SELECT * FROM trace_back($1)", [fgLot])).rows;
    expect(back.map((r) => r.lot_no).sort()).toEqual([fgLot, chipLot, a.lotNo, b.lotNo].sort());
    expect(back.find((r) => r.lot_no === a.lotNo)).toMatchObject({ depth: 2, used_kg: "400.000", supplier_batch_no: a.batch, supplier: "Test Supplier" });
    expect(back.find((r) => r.lot_no === a.lotNo).qc).toMatch(/clear 1000\.000 kg by QC_HEAD.*Passed/);

    const forward = (await app.query("SELECT * FROM trace_forward($1)", [a.batch])).rows;
    expect(forward.map((r) => r.lot_no)).toEqual([a.lotNo, chipLot, fgLot]);
    expect(forward[2]).toMatchObject({ depth: 2, stock_kg: "300.000" });
    expect(forward[2].went_out).toMatch(/SMP-77: 95\.000 kg/);
    expect(forward[0].stock_kg).toBe("600.000");
  });

  // Stands in for work order closure, which the production module will bring.
  async function made(wo: string, lotNo: string, pool: string, type: string, item?: string) {
    const it = item ?? (await makeItem(type));
    const c = await owner.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.user_id', $1, true)", [rmHead]);
      const { rows } = await c.query("SELECT _create_lot($1, $2, 'produced', 100, current_date, NULL, $3, $4) AS v", [pool, it, wo, lotNo]);
      await c.query("COMMIT");
      return rows[0].v as string;
    } finally {
      c.release();
    }
  }

  test("a reversed issue leaves no trace, and a running work order already shows", async () => {
    const r = await receive("100");
    await decide(r.location, "clear", "100");
    const wo = await makeWorkOrder(prodHead);
    const id = await issue(wo, await rmLocation(r.lotNo), "10");
    expect((await app.query("SELECT * FROM trace_forward($1)", [r.batch])).rowCount).toBe(2);
    await undo((await one("SELECT movement_id FROM material_issues WHERE id = $1", id)).movement_id);
    expect((await app.query("SELECT * FROM trace_forward($1)", [r.batch])).rowCount).toBe(1);
    expect((await app.query("SELECT * FROM trace_forward('no such batch')")).rowCount).toBe(0);
  });

  test("the lot ledger ends at what is really there", async () => {
    const r = await receive("100");
    await decide(r.location, "clear", "70");
    await decide(r.location, "reject", "30", "Wet");
    const wo = await makeWorkOrder(prodHead);
    await issue(wo, await rmLocation(r.lotNo), "25");
    const { rows } = await app.query("SELECT * FROM lot_ledger($1)", [r.lotNo]);
    expect(rows.map((x) => x.balance_kg)).toEqual(["100.000", "100.000", "70.000", "45.000"]);
  });
});

describe("reports and alerts", () => {
  test("value by pool includes what is in transit, at each lot's own cost", async () => {
    const value = async () => (await one("SELECT coalesce(sum(value), 0) AS v FROM stock_valuation")).v;
    const before = Number(await value());
    const H = await makeGodown();
    const s = await stock({ by: rmHead, bay: G.bays[0]!, kg: "100", cost: "12.3400" });
    await call(incharge, "send_transfer", G.id, H.id, null, [{ location_id: s.location, dest_sub_location_id: H.bays[0], kg: "40" }], "Space");
    expect(Number(await value()) - before).toBeCloseTo(1234, 4);
  });

  test("ageing puts each lot in the band of its origin date", async () => {
    const item = await makeItem();
    const day = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
    for (const [n, kg] of [[5, "1"], [60, "2"], [200, "4"], [300, "8"]] as const) await stock({ by: rmHead, bay: G.bays[0]!, kg, item, originDate: day(n) });
    expect(await one("SELECT kg_0_30, kg_31_90, kg_91_240, kg_over_240 FROM stock_ageing WHERE item_id = $1", item))
      .toEqual({ kg_0_30: "1.000", kg_31_90: "2.000", kg_91_240: "4.000", kg_over_240: "8.000" });
  });

  test("a transfer alerts after 24 hours, and a waiting correction alerts until it is settled", async () => {
    const H = await makeGodown();
    const s = await stock({ by: rmHead, bay: G.bays[0]!, kg: "100" });
    const t = await call(incharge, "send_transfer", G.id, H.id, null, [{ location_id: s.location, dest_sub_location_id: H.bays[0], kg: "40" }], "Space");
    const no = (await one("SELECT challan_no FROM transfers WHERE id = $1", t)).challan_no;
    const alerts = async (ref: string) => (await app.query("SELECT kind FROM store_alerts WHERE ref = $1", [ref])).rows;
    expect(await alerts(no)).toEqual([]);
    await owner.query("UPDATE transfers SET sent_at = now() - interval '25 hours' WHERE id = $1", [t]);
    expect(await alerts(no)).toEqual([{ kind: "transfer_late" }]);

    const c = await call(incharge, "raise_correction", s.lot, G.bays[0], "59", null, null, "Torn bag");
    const ref = (await one("SELECT correction_no FROM corrections WHERE id = $1", c)).correction_no;
    expect(await alerts(ref)).toEqual([{ kind: "correction_waiting" }]);
    await call(rmHead, "approve_correction", c);
    expect(await alerts(ref)).toEqual([]);
  });
});

// Last, because approval locks it for good.
describe("opening balance", () => {
  let itemCode: string, item: string, godownCode: string;
  const row = (o: object = {}) => ({
    item_code: itemCode, pool: "RM", lot_no: null, godown_code: godownCode, bay_code: "B1", kg: "100", bags: null, loose_kg: null,
    cost: "50.25", origin_date: "2026-01-05", supplier_batch_no: "OLD-1", ...o,
  });
  const add = (by: string, ...rows: object[]) => call(by, "add_opening_lines", rows);
  const mine = async () => (await app.query("SELECT * FROM opening_balance_lines WHERE item_id = $1 AND removed_at IS NULL ORDER BY id", [item])).rows;

  beforeAll(async () => {
    item = await makeItem();
    itemCode = await code("items", "item_code", item);
    godownCode = await code("godowns", "godown_code", G.id);
  });

  test("one bad row refuses the whole paste and says which row", async () => {
    for (const [bad, why] of [
      [{ item_code: "NOPE" }, /Row 2: item NOPE/], [{ pool: "Attic" }, /Row 2: pool Attic/], [{ bay_code: "Z9" }, /Row 2: there is no bay Z9/],
      [{ kg: "0" }, /Row 2/], [{ cost: null }, /Row 2: cost/], [{ origin_date: "2099-01-01" }, /Row 2: origin date/], [{ kg: "1.2345" }, /Row 2/],
    ] as const) {
      await refused(add(rmHead, row(), row(bad)), "RC008", why);
    }
    expect(await mine()).toEqual([]);
    await refused(add(incharge, row()), "RC007");
  });

  test("a draft touches no stock, and a line can be taken out", async () => {
    await add(rmHead, row(), row({ lot_no: "50321", kg: "60" }), row({ lot_no: "50321", kg: "40", bay_code: "b2" }), row({ kg: "5" }));
    await refused(add(rmHead, row({ lot_no: "50321", cost: "51" })), "RC008", /different cost/);
    const lines = await mine();
    expect(lines).toHaveLength(4);
    await call(rmHead, "remove_opening_line", lines[3].id);
    expect((await app.query("SELECT 1 FROM stock_lots WHERE item_id = $1", [item])).rowCount).toBe(0);
  });

  test("only Management approves, never their own lines, and only once old lot numbers are covered", async () => {
    await refused(call(rmHead, "approve_opening_balance"), "RC007");
    await refused(call(rmHead, "set_last_lot_no", 50500), "RC007");
    await refused(call(mgmt, "approve_opening_balance"), "RC008", /Lot 50321 is listed/);
    await call(mgmt, "set_last_lot_no", 50500);
    await refused(call(mgmt, "set_last_lot_no", 50499), "RC008");
    const own = await add(mgmt, row({ kg: "1", lot_no: "OWN" }));
    expect(own).toBe(1);
    await refused(call(mgmt, "approve_opening_balance"), "RC004");
    expect(await call(mgmt2, "approve_opening_balance")).toBe(4);
  });

  test("approval makes the lots and movements, and one lot in two bays stays one lot", async () => {
    const lots = (await app.query("SELECT lot_no, origin, origin_date::text, cost_per_kg FROM stock_lots WHERE item_id = $1 ORDER BY id", [item])).rows;
    expect(lots.map((l) => l.lot_no)).toEqual(["OB00001", "50321", "OWN"]);
    expect(lots[1]).toMatchObject({ origin: "opening", origin_date: "2026-01-05", cost_per_kg: "50.2500" });
    expect((await one("SELECT total_kg FROM item_stock WHERE item_id = $1 AND pool = 'RM'", item)).total_kg).toBe("201.000");
    expect((await one("SELECT last_number FROM lot_counters WHERE series = 'production'")).last_number).toBeGreaterThanOrEqual(50500);
  });

  test("then it is locked for good", async () => {
    await refused(add(rmHead, row()), "RC008", /locked/);
    await refused(call(rmHead, "remove_opening_line", (await mine())[0].id), "RC008", /locked/);
    await refused(call(mgmt2, "approve_opening_balance"), "RC008", /locked/);
    await refused(call(mgmt, "set_last_lot_no", 50900), "RC008", /locked/);
    await refused(undo((await mine())[0].movement_id), "RC008", /locked/);
    // Not even by editing the line directly.
    await expect(app.query("UPDATE opening_balance_lines SET kg = 1")).rejects.toThrow(/permission denied/);
  });
});
