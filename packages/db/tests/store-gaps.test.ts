// What Ray Colors' own sheet does that Store first lacked: reorder levels, customer returns,
// trials without a work order, a reference on what leaves, and washing colours they can add.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { app, as, call, closePools, kgAt, makeGodown, makeItem, makeUser, one, refused, stock } from "./helpers.js";

let rmIncharge: string, obrIncharge: string, fgIncharge: string, rmHead: string, mgmt: string;
let G: { id: string; bays: string[] };

beforeAll(async () => {
  [rmIncharge, obrIncharge, fgIncharge, rmHead, mgmt] = (await Promise.all(
    ["RM_INCHARGE", "OBR_INCHARGE", "FG_INCHARGE", "RM_HEAD", "MANAGEMENT"].map((p) => makeUser(p)),
  )) as [string, string, string, string, string];
  G = await makeGodown();
});
afterAll(async () => {
  const { rows } = await app.query("SELECT * FROM stock_mismatches");
  await closePools();
  expect(rows).toEqual([]);
});

const setLevels = (by: string, item: string, min: string, reorder: string) =>
  as(by, (c) => c.query("UPDATE items SET min_level_kg = $2, reorder_kg = $3 WHERE id = $1", [item, min, reorder]));
const lotNoOf = async (lot: string) => (await one("SELECT lot_no FROM stock_lots WHERE id = $1", lot)).lot_no as string;

describe("minimum level and reorder", () => {
  test("only a head sets the levels", async () => {
    const item = await makeItem();
    await refused(setLevels(rmIncharge, item, "100", "500"), "RC007");
    await setLevels(rmHead, item, "100", "500");
    expect(await one("SELECT min_level_kg, reorder_kg FROM items WHERE id = $1", item)).toEqual({ min_level_kg: "100.000", reorder_kg: "500.000" });
  });

  test("free stock below the minimum raises a Reorder alert; Quarantine does not count", async () => {
    const item = await makeItem();
    await setLevels(rmHead, item, "100", "500");
    const code = (await one("SELECT item_code FROM items WHERE id = $1", item)).item_code;
    await stock({ by: rmHead, bay: G.bays[0]!, kg: "60", item });
    await stock({ by: rmHead, bay: G.bays[0]!, kg: "400", item, pool: "QUARANTINE" });
    expect(await one("SELECT free_kg, awaiting_qc_kg, needs_reorder FROM item_reorder WHERE item_id = $1", item))
      .toEqual({ free_kg: "60.000", awaiting_qc_kg: "400.000", needs_reorder: true });
    const alert = await one("SELECT message FROM store_alerts WHERE kind = 'reorder' AND ref = $1", code);
    expect(alert.message).toMatch(/60 kg free, below the minimum of 100 kg\. Reorder 500 kg \(400 kg waiting for QC\)/);

    await stock({ by: rmHead, bay: G.bays[1]!, kg: "50", item });
    expect((await one("SELECT needs_reorder FROM item_reorder WHERE item_id = $1", item)).needs_reorder).toBe(false);
    expect(await one("SELECT count(*)::int AS n FROM store_alerts WHERE kind = 'reorder' AND ref = $1", code)).toEqual({ n: 0 });
  });

  test("an item without a minimum is never in the list", async () => {
    const item = await makeItem();
    expect(await one("SELECT count(*)::int AS n FROM item_reorder WHERE item_id = $1", item)).toEqual({ n: 0 });
  });
});

describe("customer returns", () => {
  test("go into Rejection under the lot number they went out with, at that lot's cost", async () => {
    const product = await makeItem("FG");
    const sold = await stock({ by: rmHead, bay: G.bays[0]!, kg: "500", pool: "FG", item: product, cost: "312.5000" });
    const lotNo = await lotNoOf(sold.lot);
    const id = await call(obrIncharge, "receive_customer_return", "Test Party", product, lotNo, "136.1", null, null, G.bays[1], "Choking issue at party side", "Mix 10% in next white batch");
    const r = await one("SELECT * FROM customer_returns WHERE id = $1", id);
    expect(r).toMatchObject({ party: "Test Party", from_lot_no: lotNo, kg: "136.100", instructions: "Mix 10% in next white batch", is_reversed: false });
    expect(r.return_no).toMatch(/^CR-\d{5}$/);
    const lot = await one("SELECT lot_no, pool, origin, cost_per_kg, parent_lot_id FROM stock_lots WHERE id = $1", r.lot_id);
    expect(lot).toEqual({ lot_no: lotNo, pool: "REJECTION", origin: "customer_return", cost_per_kg: "312.5000", parent_lot_id: sold.lot });
    const m = await one("SELECT from_place, to_place, doc_type, doc_ref FROM movements WHERE id = $1", r.movement_id);
    expect(m).toEqual({ from_place: "CUSTOMER", to_place: "REJECTION", doc_type: "customer_return", doc_ref: r.return_no });

    // A second return of the same lot on the same day joins the same Rejection lot.
    const id2 = await call(obrIncharge, "receive_customer_return", "Test Party", product, lotNo, "10", null, null, G.bays[1], "More of the same", null);
    expect((await one("SELECT lot_id FROM customer_returns WHERE id = $1", id2)).lot_id).toBe(r.lot_id);
  });

  test("only someone who keeps Rejection, or a head, receives one", async () => {
    const product = await makeItem("FG");
    const sold = await stock({ by: rmHead, bay: G.bays[0]!, kg: "50", pool: "FG", item: product });
    await refused(call(rmIncharge, "receive_customer_return", "P", product, await lotNoOf(sold.lot), "5", null, null, G.bays[0], "x", null), "RC007", /does not handle Rejection/);
    await call(rmHead, "receive_customer_return", "P", product, await lotNoOf(sold.lot), "5", null, null, G.bays[0], "x", null);
  });

  test("a lot from before the ERP needs its cost per kg", async () => {
    const product = await makeItem("FG");
    await refused(call(obrIncharge, "receive_customer_return", "P", product, "15473", "20", null, null, G.bays[0], "Old lot", null), "RC008", /not on record\. Enter its cost per kg/);
    const id = await call(obrIncharge, "receive_customer_return", "P", product, "15473", "20", null, null, G.bays[0], "Old lot", null, "250");
    const lot = await one("SELECT l.lot_no, l.cost_per_kg, l.parent_lot_id FROM customer_returns r JOIN stock_lots l ON l.id = r.lot_id WHERE r.id = $1", id);
    expect(lot).toEqual({ lot_no: "15473", cost_per_kg: "250.0000", parent_lot_id: null });
  });

  test("reversing the movement marks the return reversed", async () => {
    const product = await makeItem("FG");
    const sold = await stock({ by: rmHead, bay: G.bays[0]!, kg: "50", pool: "FG", item: product });
    const id = await call(obrIncharge, "receive_customer_return", "P", product, await lotNoOf(sold.lot), "7", null, null, G.bays[0], "Wrong entry", null);
    const r = await one("SELECT movement_id FROM customer_returns WHERE id = $1", id);
    await call(mgmt, "reverse_movement", r.movement_id, "Entered twice");
    expect((await one("SELECT is_reversed FROM customer_returns WHERE id = $1", id)).is_reversed).toBe(true);
  });
});

describe("trials and what leaves the company", () => {
  test("material goes to a trial without a work order, but only with its reference", async () => {
    const s = await stock({ by: rmHead, bay: G.bays[0]!, kg: "100" });
    await refused(call(rmIncharge, "post_movement", s.location, "TRIAL", "2.59", null, null, "MWCNT trial", "trial"), "RC008", /trial or R&D reference/);
    await call(rmIncharge, "post_movement", s.location, "TRIAL", "2.59", null, null, "MWCNT trial", "trial", "MOR EXP RD 25-22");
    expect(await kgAt(s.location)).toBe("97.410");
    expect(await one("SELECT to_place, doc_ref FROM movements WHERE lot_id = $1 ORDER BY id DESC LIMIT 1", s.lot)).toEqual({ to_place: "TRIAL", doc_ref: "MOR EXP RD 25-22" });
  });

  test("a sample needs its reference; a dispatch goes only through Sales", async () => {
    const s = await stock({ by: rmHead, bay: G.bays[0]!, kg: "100", pool: "FG", item: await makeItem("FG") });
    await refused(call(fgIncharge, "post_movement", s.location, "SAMPLE", "10", null, null, "Sample", "sample", "  "), "RC008", /invoice or DC number/);
    await call(fgIncharge, "post_movement", s.location, "SAMPLE", "10", null, null, "Sample", "sample", "RC/1093/25-26");
    await refused(call(fgIncharge, "post_movement", s.location, "DISPATCH", "10", null, null, "Order", "dispatch", "INV-1"), "RC002", /Sales → Dispatch/);
  });
});

describe("washing categories", () => {
  test("a head adds a colour; it can then tag a washing lot; an incharge cannot add one", async () => {
    const code = `YELLOW${Date.now() % 100000}`;
    await refused(as(obrIncharge, (c) => c.query("INSERT INTO washing_categories (category_code, name) VALUES ($1, 'Yellow wash')", [code])), "RC007");
    await as(rmHead, (c) => c.query("INSERT INTO washing_categories (category_code, name) VALUES ($1, 'Yellow wash')", [code]));
    const w = await stock({ by: rmHead, bay: G.bays[0]!, kg: "30", pool: "WASHING" });
    await call(rmHead, "add_lot_tag", w.lot, "washing_category", code);
    await as(rmHead, (c) => c.query("UPDATE washing_categories SET is_active = false WHERE category_code = $1", [code]));
    const w2 = await stock({ by: rmHead, bay: G.bays[0]!, kg: "30", pool: "WASHING" });
    await refused(call(rmHead, "add_lot_tag", w2.lot, "washing_category", code), "RC008", /Unknown washing category/);
  });
});
