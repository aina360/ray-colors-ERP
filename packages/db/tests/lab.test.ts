// The Lab module: who may do what, when a reading may be seen, and what a report lets Store and Sales do.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { app, as, call, closePools, insert, locationOf, makeGodown, makeItem, makeUser, one, owner, refused, stock } from "./helpers.js";

let incharge: string, operator: string, other: string, tech: string, production: string, purchase: string, office: string, rmIncharge: string,
  prodHead: string, fgIncharge: string, sales: string, dispatch: string, mgmt: string;
let U: { id: string; bays: string[] };
let mfi: string, shade: string, ash: string;

beforeAll(async () => {
  [incharge, operator, other, tech, production, purchase, office, rmIncharge, prodHead, fgIncharge, sales, dispatch, mgmt] = (await Promise.all(
    ["LAB_INCHARGE", "LAB_OPERATOR", "LAB_OPERATOR", "TECH_HEAD", "PRODUCTION", "PURCHASE", "KD_OFFICE", "RM_INCHARGE", "PROD_HEAD", "FG_INCHARGE", "SALES", "DISPATCH", "MANAGEMENT"]
      .map((p) => makeUser(p)),
  )) as any;
  U = await makeGodown();
  const make = (name: string, kind: string, ops: string[]) => as(incharge, async (c) =>
    (await c.query("SELECT save_lab_test(NULL, $1, $2, $3, NULL, 15, 10, $4, true) AS v", [`${name} ${Date.now()}`, kind, kind === "number" ? "%" : null, ops])).rows[0].v as string);
  [mfi, shade, ash] = [await make("MFI", "number", [operator, other]), await make("Shade", "judged", [operator]), await make("Ash", "number", [operator])];
});
afterAll(async () => {
  const { rows } = await app.query("SELECT * FROM stock_mismatches");
  await closePools();
  expect(rows).toEqual([]);
});

const spec = (item: string, t: string, type: string, a: string | null = null, b: string | null = null, by = incharge) =>
  call(by, "save_lab_spec", item, t, type, a, b, null, null, null, true);
/** A product that must have an MFI of 12 ± 2 and match the standard by eye. */
async function product(type = "FG") {
  const item = await makeItem(type);
  await spec(item, mfi, "target", "12", "2");
  await spec(item, shade, "judged");
  return item;
}
const lotOf = async (item: string): Promise<string> => call(prodHead, "create_work_order", item, "1000", "2027-01-31");
const ask = (wo: string, stage = "final", batch = 1, by = production): Promise<string> =>
  call(by, "raise_lab_request", "production", stage, wo, null, null, batch, "500", null, null, null);
const status = async (id: string) => (await one("SELECT status FROM lab_requests WHERE id = $1", id)).status;
const testsOf = async (id: string) => (await owner.query("SELECT * FROM lab_request_tests WHERE request_id = $1 ORDER BY id", [id])).rows;
const seen = (by: string, id: string) => as(by, async (c) => (await c.query("SELECT * FROM lab_tests_for_me() WHERE request_id = $1 ORDER BY id", [id])).rows);
/** From received to locked, with this MFI. */
async function report(id: string, value: string, ok = true) {
  const [a, b] = await testsOf(id);
  await call(incharge, "set_lab_reading", a.id, value, null);
  await call(incharge, "set_lab_reading", b.id, null, ok);
  return call(incharge, "lock_lab_report", id, "Rack 1") as Promise<string>;
}

describe("tests and parameters", () => {
  test("the office may set parameters, and nobody outside the lab's desk", async () => {
    const item = await makeItem("FG");
    await spec(item, mfi, "target", "12", "2", office);
    expect(await one("SELECT low, high FROM lab_specs WHERE item_id = $1", item)).toEqual({ low: "10.0000", high: "14.0000" });
    await refused(spec(item, mfi, "target", "12", "3", production), "RC007");
    await refused(spec(item, mfi, "target", "12", "3", operator), "RC007");
    // The office does desk work only: no declaration to a customer, no readings.
    await refused(call(office, "set_filler_free", item, true), "RC007");
  });

  test("figures that cannot be right are stopped", async () => {
    const item = await makeItem("FG");
    await refused(spec(item, mfi, "target", "2", "12"), "RC008", /tolerance \(12\) is larger than the target \(2\)/);
    await refused(spec(item, mfi, "range", "20", "10"), "RC008", /above the highest/);
    await refused(spec(item, mfi, "max"), "RC008", /Enter the limit/);
    await refused(spec(item, mfi, "judged"), "RC008", /gives a number/);
    await refused(spec(item, shade, "max", "5"), "RC008", /judged by eye/);
  });

  test("a request keeps the parameters it was raised with", async () => {
    const item = await product();
    const id = await ask(await lotOf(item));
    await spec(item, mfi, "target", "20", "1");
    expect((await testsOf(id))[0]).toMatchObject({ low: "10.0000", high: "14.0000" });
  });
});

describe("from request to report", () => {
  test("received, allocated, testing, review, passed", async () => {
    const id = await ask(await lotOf(await product()));
    const [a, b] = await testsOf(id);
    expect(await status(id)).toBe("received");
    await call(office, "allocate_lab_test", a.id, operator);
    expect(await status(id)).toBe("received");   // one test still has nobody
    await call(incharge, "allocate_lab_test", b.id, operator);
    expect(await status(id)).toBe("allocated");
    await call(operator, "start_lab_test", a.id);
    expect(await status(id)).toBe("testing");
    await call(operator, "finish_lab_test", a.id, "12.4", null, "Two readings taken");
    await call(operator, "finish_lab_test", b.id, null, null, null);   // only "test done"
    expect(await status(id)).toBe("review");
    await refused(call(incharge, "lock_lab_report", id, null), "RC008", /2 of 2 tests still need a final reading/);
    expect(await report(id, "12.4")).toBe("passed");
    await refused(call(incharge, "set_lab_reading", a.id, "13", null), "RC008", /already locked/);
  });

  test("the limits themselves pass, just outside them fails", async () => {
    const at = async (v: string) => report(await ask(await lotOf(await product())), v);
    expect([await at("10"), await at("14"), await at("9.9999"), await at("14.0001")]).toEqual(["passed", "passed", "failed", "failed"]);
    expect(await report(await ask(await lotOf(await product())), "12", false)).toBe("failed");   // judged by eye
  });

  test("a test goes only to an operator listed for it, and only they may do it", async () => {
    const id = await ask(await lotOf(await product()));
    const [a, b] = await testsOf(id);
    await refused(call(incharge, "allocate_lab_test", b.id, other), "RC008", /not listed for this test/);
    await call(incharge, "allocate_lab_test", a.id, operator);
    await refused(call(other, "start_lab_test", a.id), "RC007");
    await refused(call(production, "finish_lab_test", a.id, "12", null, null), "RC007");
    await refused(call(operator, "set_lab_reading", a.id, "12", null), "RC007");
    await refused(call(office, "set_lab_reading", a.id, "12", null), "RC007");
    await refused(call(operator, "allocate_lab_test", b.id, operator), "RC007");
  });

  test("the sequence of an operator's queue can be changed", async () => {
    const me = await makeUser("LAB_OPERATOR");
    const t = await as(incharge, async (c) => (await c.query("SELECT save_lab_test(NULL, $1, 'number', NULL, NULL, 5, 0, $2, true) AS v", [`Queue ${Date.now()}`, [me]])).rows[0].v);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const item = await makeItem("FG");
      await spec(item, t, "max", "5");
      const [x] = await testsOf(await ask(await lotOf(item)));
      await call(incharge, "allocate_lab_test", x.id, me);
      ids.push(x.id);
    }
    const queue = () => as(me, async (c) => (await c.query("SELECT id FROM lab_tests_for_me() WHERE mine ORDER BY seq")).rows.map((r) => r.id));
    expect(await queue()).toEqual(ids);
    await call(incharge, "move_lab_test", ids[2], true);
    expect(await queue()).toEqual([ids[0], ids[2], ids[1]]);
    await call(incharge, "move_lab_test", ids[0], true);   // already first
    expect(await queue()).toEqual([ids[0], ids[2], ids[1]]);
    await refused(call(me, "move_lab_test", ids[1], true), "RC007");
  });

  test("one request for the same lot, batch and final stage", async () => {
    const wo = await lotOf(await product());
    await ask(wo);
    await refused(ask(wo), "RC008", /already there for this lot, batch 01/);
    await ask(wo, "final", 2);
    await refused(ask(wo, "initial", 1, sales), "RC007");
  });
});

describe("who sees a reading", () => {
  test("nobody outside the lab before the lock, and everybody after it", async () => {
    const id = await ask(await lotOf(await product()));
    const [a] = await testsOf(id);
    await call(incharge, "allocate_lab_test", a.id, operator);
    await call(operator, "finish_lab_test", a.id, "19", null, "Looks high");
    const hidden = { operator_value: null, operator_note: null, final_value: null, passed: null };
    expect((await seen(production, id))[0]).toMatchObject({ ...hidden, operator: expect.any(String) });
    expect((await seen(incharge, id))[0]).toMatchObject({ operator_value: "19.0000", operator_note: "Looks high" });
    expect(await seen(other, id)).toEqual([]);              // another operator does not see it at all
    expect((await seen(operator, id)).length).toBe(1);      // only their own test
    await report(id, "19");
    expect((await seen(production, id))[0]).toMatchObject({ final_value: "19.0000", passed: false, operator_value: null });
    expect((await seen(operator, id))[0]).toMatchObject({ final_value: null, operator_value: "19.0000" });
  });

  test("the app cannot read the tables behind it", async () => {
    await refused(as(sales, (c) => c.query("SELECT * FROM lab_request_tests")), "42501");
    await refused(as(sales, (c) => c.query("SELECT * FROM lab_corrections")), "42501");
    await refused(as(mgmt, (c) => c.query("UPDATE lab_requests SET status = 'passed'")), "42501");
  });
});

describe("after a failure", () => {
  test("a wrong reading is corrected with a reason, and the old one is kept", async () => {
    const id = await ask(await lotOf(await product()));
    const [a] = await testsOf(id);
    expect(await report(id, "124")).toBe("failed");
    await refused(call(incharge, "correct_lab_reading", a.id, "12.4", null, " "), "RC008", /Reason is mandatory/);
    await refused(call(production, "correct_lab_reading", a.id, "12.4", null, "x"), "RC007");
    await refused(call(office, "correct_lab_reading", a.id, "12.4", null, "x"), "RC007");
    expect(await call(tech, "correct_lab_reading", a.id, "12.4", null, "Decimal point left out")).toBe("passed");
    expect(await one("SELECT revision, status FROM lab_requests WHERE id = $1", id)).toEqual({ revision: 1, status: "passed" });
    expect((await seen(production, id))[0].corrections).toMatchObject([{ revision: 1, old_value: "124", new_value: "12.4", reason: "Decimal point left out" }]);
    await refused(owner.query("UPDATE lab_corrections SET reason = 'x'"), "RC006");
    await refused(owner.query("DELETE FROM lab_requests"), "RC006");
  });

  test("release on deviation keeps the measured value", async () => {
    const id = await ask(await lotOf(await product()));
    const [a] = await testsOf(id);
    await report(id, "15");
    await refused(call(production, "release_lab_request", id, "Send it"), "RC007");
    await refused(call(office, "release_lab_request", id, "Send it"), "RC007");
    await refused(call(tech, "release_lab_request", id, ""), "RC008", /Reason/);
    await call(tech, "release_lab_request", id, "Customer agreed by mail");
    expect(await status(id)).toBe("released");
    expect((await seen(sales, id))[0]).toMatchObject({ final_value: "15.0000", passed: false });
    await refused(call(incharge, "correct_lab_reading", a.id, "12", null, "x"), "RC008");
  });

  test("a retest repeats every test, and the failed report stays", async () => {
    const id = await ask(await lotOf(await product()));
    await call(incharge, "add_lab_request_test", id, ash, "550 °C");
    const rows = await testsOf(id);
    for (const t of rows) await call(incharge, "set_lab_reading", t.id, t.spec_type === "judged" ? null : "30", t.spec_type === "judged" ? true : null);
    expect(await call(incharge, "lock_lab_report", id, null)).toBe("failed");
    const again = await call(production, "retest_lab_request", id, "5 kg carrier added");
    expect((await testsOf(again)).map((t) => t.test_id).sort()).toEqual([mfi, shade, ash].sort());
    await refused(call(production, "retest_lab_request", id, "Again"), "RC008", /already retested/);
    await refused(call(tech, "release_lab_request", id, "x"), "RC008", /Decide on the retest/);
    await refused(call(incharge, "cancel_lab_request", again, "Not needed"), "RC008", /must be finished/);
    expect(await status(id)).toBe("failed");
  });

  test("a result cannot be made to disappear before the lock", async () => {
    const id = await ask(await lotOf(await product()));
    const [a, b] = await testsOf(id);
    await call(incharge, "set_lab_reading", a.id, "30", null);
    await refused(call(incharge, "drop_lab_request_test", a.id, "Not needed"), "RC008", /stays on the report/);
    await refused(call(incharge, "cancel_lab_request", id, "Not needed"), "RC008", /already has results/);
    await call(incharge, "drop_lab_request_test", b.id, "No lamp today");
    expect(await call(incharge, "lock_lab_report", id, null)).toBe("failed");
  });
});

describe("joined to Store", () => {
  const receive = async (item: string) => {
    const grn = await call(rmIncharge, "receive_goods", "Test Supplier", "PO-9", null, [{ item_id: item, kg: "500", supplier_batch_no: "SB-1", sub_location_id: U.bays[0], rate: "100" }]);
    const { lot_id } = await one("SELECT lot_id FROM goods_inward_lines WHERE goods_inward_id = $1", grn);
    return { lot: lot_id as string, at: await locationOf(lot_id, U.bays[0]!) };
  };
  const decide = (at: string, decision: string, kg: string | null = "500") => call(tech, "qc_decide", at, decision, kg, null, null, "Lab report", null);
  const requestOf = async (lot: string) => (await one("SELECT * FROM lab_requests WHERE lot_id = $1 ORDER BY id DESC LIMIT 1", lot));

  test("received material asks for its own QC, and is cleared only after it passed", async () => {
    const { lot, at } = await receive(await product("RM"));
    const r = await requestOf(lot);
    expect(r).toMatchObject({ kind: "purchase", stage: "final_shipment", supplier: "Test Supplier", status: "received", qty_kg: "500.000" });
    await refused(decide(at, "clear"), "RC008", /still with the Lab/);
    await decide(at, "hold", null);                  // holding is always possible
    await report(r.id, "12");
    await decide(at, "clear");
  });

  test("failed material is rejected, or cleared after a release on deviation", async () => {
    const bad = await receive(await product("RM"));
    await report((await requestOf(bad.lot)).id, "50");
    await refused(decide(bad.at, "clear"), "RC008", /failed in the Lab/);
    await decide(bad.at, "reject", "100");
    await call(incharge, "release_lab_request", (await requestOf(bad.lot)).id, "Use only in black");
    await decide(bad.at, "clear", "400");
  });

  test("an item without parameters is not held up", async () => {
    const { lot, at } = await receive(await makeItem("RM"));
    expect((await app.query("SELECT 1 FROM lab_requests WHERE lot_id = $1", [lot])).rows).toEqual([]);
    await decide(at, "clear");
  });

  test("a sample before shipment needs the supplier", async () => {
    const item = await product("RM");
    const sample = (supplier: string | null, by = purchase) => call(by, "raise_lab_request", "purchase", "pre_shipment", null, null, item, null, null, supplier, "PO-5", null);
    await refused(sample(null), "RC008", /Supplier is mandatory/);
    await refused(sample("A", production), "RC007");
    expect(await status(await sample("Alpha"))).toBe("received");
  });
});

describe("joined to Work orders and Sales", () => {
  let party: string;
  beforeAll(async () => { party = await insert("INSERT INTO parties (name, state) VALUES ($1, 'Gujarat')", `Lab party ${Date.now()}`); });
  /** 500 kg of a lot in FG, and a dispatch planned for 100 of it. */
  async function made(item: string) {
    const wo = await lotOf(item);
    const rm = await stock({ by: mgmt, bay: U.bays[0]!, kg: "600" });
    await call(rmIncharge, "issue_material", wo, rm.location, "500", null, null, "Charge", null);
    await call(fgIncharge, "record_work_order_output", wo, [{ pool: "FG", kg: "500", sub_location_id: U.bays[1] }], "Made");
    const { at } = await one("SELECT s.id AS at FROM stock_locations s JOIN stock_lots l ON l.id = s.lot_id WHERE l.source_work_order_id = $1", wo);
    const so = await call(sales, "create_sales_order", party, item, "100", null, null, null, null, null, null);
    const d = await call(sales, "plan_dispatch", so, U.id, "100", "2026-12-31", null, null);
    return { wo, load: () => call(dispatch, "load_dispatch", d, [{ location_id: at, kg: "100" }], "GJ-01-AA-1111", null, null, null) };
  }
  const qc = async (wo: string) => (await app.query("SELECT qc FROM lab_lot_status WHERE work_order_id = $1", [wo])).rows[0]?.qc;

  test("a lot is loaded only when every batch has passed Final QC", async () => {
    const { wo, load } = await made(await product());
    expect(await qc(wo)).toBe("none");
    await refused(load(), "RC008", /Final QC has not been asked for/);
    await report(await ask(wo, "initial"), "12");
    expect(await qc(wo)).toBe("none");               // an initial pass is not a final one
    const one_ = await ask(wo, "final", 1), two = await ask(wo, "final", 2);
    await report(one_, "12");
    await refused(load(), "RC008", /still with the Lab/);
    await report(two, "30");
    expect(await qc(wo)).toBe("failed");
    await refused(load(), "RC008", /failed Final QC/);
    await report(await call(production, "retest_lab_request", two, "Blended again"), "13");
    expect(await qc(wo)).toBe("ok");
    await load();
  });

  test("a release on deviation also lets it go", async () => {
    const { wo, load } = await made(await product());
    const id = await ask(wo);
    await report(id, "30");
    await call(incharge, "release_lab_request", id, "Customer accepts");
    await load();
  });

  test("a product without parameters goes as before", async () => {
    const { wo, load } = await made(await makeItem("FG"));
    expect(await qc(wo)).toBeUndefined();
    await load();
  });
});
