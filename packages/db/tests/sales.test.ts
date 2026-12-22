// The Sales module: a sales order, then each dispatch planned by Sales, loaded by Dispatch,
// invoiced by Accounts and let out by Security. Stock leaves only when it is loaded.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { app, as, call, closePools, insert, kgAt, makeGodown, makeItem, makeUser, one, owner, refused, stock } from "./helpers.js";

let sales: string, salesHead: string, dispatch: string, accounts: string, security: string, rmIncharge: string, fgHead: string, mgmt: string;
let U1: { id: string; bays: string[] }, U2: { id: string; bays: string[] };
let party: string;

beforeAll(async () => {
  [sales, salesHead, dispatch, accounts, security, rmIncharge, fgHead, mgmt] = (await Promise.all(
    ["SALES", "SALES_HEAD", "DISPATCH", "ACCOUNTS", "SECURITY", "RM_INCHARGE", "FG_HEAD", "MANAGEMENT"].map((p) => makeUser(p)),
  )) as string[] as [string, string, string, string, string, string, string, string];
  [U1, U2] = [await makeGodown(), await makeGodown()];
  party = await insert("INSERT INTO parties (name, gstin, state) VALUES ($1, '24AAAAA0000A1Z5', 'Gujarat')", `Party ${Date.now()}`);
});
afterAll(async () => {
  const { rows } = await app.query("SELECT * FROM stock_mismatches");
  await closePools();
  expect(rows).toEqual([]);
});

const inDays = (d: number) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
const book = async (id: string) => one("SELECT * FROM sales_order_book WHERE id = $1", id);
const order = (by: string, item: string, kg: string, dispatchBy: string | null = inDays(5)) =>
  call(by, "create_sales_order", party, item, kg, "PO-1", null, "VRL", "To pay", dispatchBy, "Film grade");
const reservedFor = async (no: string) =>
  (await one("SELECT coalesce(sum(open_kg), 0)::numeric(14,3) AS kg FROM reservations WHERE holder_type = 'dispatch' AND holder_ref = $1", no)).kg;
const dispatchOf = (id: string) => one("SELECT * FROM dispatches WHERE id = $1", id);

/** An order for a new product with FG stock in unit 1. */
async function ready(kg = "1000", stockKg = "2000") {
  const item = await makeItem("FG");
  const s = await stock({ by: fgHead, bay: U1.bays[0]!, kg: stockKg, pool: "FG", item });
  return { item, s, so: await order(sales, item, kg) };
}

/** A dispatch of 100 kg loaded on a vehicle. */
async function loaded(vehicle: string) {
  const { s, so } = await ready("100");
  const d = await call(sales, "plan_dispatch", so, U1.id, "100", inDays(0), null, null);
  await call(dispatch, "load_dispatch", d, [{ location_id: s.location, kg: "100" }], vehicle, null, null, null);
  return d as string;
}

describe("sales orders", () => {
  test("Sales books one; numbers run SO-; a raw material cannot be sold", async () => {
    const { so } = await ready();
    expect(await book(so)).toMatchObject({ ordered_kg: "1000.000", dispatched_kg: "0.000", balance_kg: "1000.000", to_plan_kg: "1000.000", status: "open" });
    expect((await book(so)).so_no).toMatch(/^SO-\d{5}$/);
    await refused(order(sales, await makeItem("RM"), "10"), "RC008", /finished product/);
  });

  test("only Sales and Management book orders and add parties", async () => {
    const item = await makeItem("FG");
    await refused(order(rmIncharge, item, "10"), "RC007");
    await refused(order(accounts, item, "10"), "RC007");
    await order(mgmt, item, "10");
    await refused(as(dispatch, (c) => c.query("INSERT INTO parties (name, state) VALUES ('X Ltd', 'Gujarat')")), "RC007");
    await as(sales, (c) => c.query("INSERT INTO parties (name, state) VALUES ($1, 'Gujarat')", [`New Party ${Date.now()}`]));
  });

  test("the Sales Head adjusts the quantity, never below what is dispatched or planned", async () => {
    const { so } = await ready("1000");
    await refused(call(sales, "adjust_sales_order", so, "-100", "Party cut the order"), "RC007");
    await call(salesHead, "adjust_sales_order", so, "-100", "Party cut the order");
    expect((await book(so)).ordered_kg).toBe("900.000");
    await call(sales, "plan_dispatch", so, U1.id, "600", inDays(1), null, null);
    await refused(call(salesHead, "adjust_sales_order", so, "-400", "More cut"), "RC008", /cannot be less/);
    await call(salesHead, "adjust_sales_order", so, "-300", "More cut");
    expect(await book(so)).toMatchObject({ ordered_kg: "600.000", to_plan_kg: "0.000" });
  });
});

describe("a dispatch, plan to gate", () => {
  test("plan reserves, load takes the stock, invoice, then the gate", async () => {
    const { s, so } = await ready("1000");
    const d = await call(sales, "plan_dispatch", so, U1.id, "400", inDays(1), null, "Urgent");
    const p = await dispatchOf(d);
    expect(p).toMatchObject({ status: "planned", transporter: "VRL" });
    expect(await reservedFor(p.dispatch_no)).toBe("400.000");
    expect(await book(so)).toMatchObject({ planned_kg: "400.000", to_plan_kg: "600.000", balance_kg: "1000.000" });
    await refused(call(sales, "plan_dispatch", so, U1.id, "700", inDays(1), null, null), "RC008", /Only 600\.000 kg/);

    // Order matters: no invoice before loading, no gate before invoice.
    await refused(call(accounts, "invoice_dispatch", d, "INV-1", null, null), "RC008", /is planned, not loaded/);
    await refused(call(sales, "load_dispatch", d, [{ location_id: s.location, kg: "390" }], "GJ01AB1234", null, null, null), "RC007");
    expect(await call(dispatch, "load_dispatch", d, [{ location_id: s.location, kg: "390" }], "gj01ab1234", "Ramesh", "9800000000", "LR-55")).toBe("390.000");
    expect(await kgAt(s.location)).toBe("1610.000");
    expect(await reservedFor(p.dispatch_no)).toBe("0.000");
    expect(await book(so)).toMatchObject({ dispatched_kg: "390.000", balance_kg: "610.000", planned_kg: "0.000", to_plan_kg: "610.000" });

    await refused(call(security, "let_out_dispatch", d, "GJ01AB1234", null), "RC008", /is loaded, not invoiced/);
    await refused(call(rmIncharge, "invoice_dispatch", d, "INV-1", null, null), "RC007");
    await call(accounts, "invoice_dispatch", d, `INV-${d}`, null, "EWB-1");
    await refused(call(security, "let_out_dispatch", d, "GJ01ZZ9999", null), "RC008", /must be GJ01AB1234/);
    await refused(call(sales, "let_out_dispatch", d, "GJ01AB1234", null), "RC007");
    expect(await call(security, "let_out_dispatch", d, "GJ 01 AB 1234", "Seal checked")).toMatch(/^GP-\d{5}$/);
    expect(await dispatchOf(d)).toMatchObject({ status: "gone", invoice_no: `INV-${d}`, vehicle_no: "GJ01AB1234" });
  });

  test("it loads only the order's product, from the planned unit", async () => {
    const { item, so } = await ready("100");
    const other = await stock({ by: fgHead, bay: U1.bays[0]!, kg: "100", pool: "FG" });
    const unit2 = await stock({ by: fgHead, bay: U2.bays[0]!, kg: "100", pool: "FG", item });
    const d = await call(sales, "plan_dispatch", so, U1.id, "50", inDays(1), null, null);
    await refused(call(dispatch, "load_dispatch", d, [{ location_id: other.location, kg: "50" }], "V1", null, null, null), "RC008", /product on/);
    await refused(call(dispatch, "load_dispatch", d, [{ location_id: unit2.location, kg: "50" }], "V1", null, null, null), "RC008", /Load from that unit/);
  });

  test("loading more than the order needs is refused; the whole order closes when everything has gone", async () => {
    const { s, so } = await ready("300");
    const d = await call(sales, "plan_dispatch", so, U1.id, "300", inDays(1), null, null);
    await refused(call(dispatch, "load_dispatch", d, [{ location_id: s.location, kg: "320" }], "V1", null, null, null), "RC008", /more than/);
    await call(dispatch, "load_dispatch", d, [{ location_id: s.location, kg: "300" }], "V1", null, null, null);
    expect(await book(so)).toMatchObject({ status: "closed", close_reason: "Fully dispatched", balance_kg: "0.000" });
    await refused(call(sales, "plan_dispatch", so, U1.id, "1", inDays(1), null, null), "RC008", /closed/);
  });

  test("a planned dispatch can be cancelled, which lets go of its claim", async () => {
    const { so } = await ready("500");
    const d = await call(sales, "plan_dispatch", so, U1.id, "200", inDays(1), null, null);
    const no = (await dispatchOf(d)).dispatch_no;
    await refused(call(salesHead, "close_sales_order", so, "Party cancelled"), "RC008", /Cancel it first/);
    await call(sales, "cancel_dispatch", d, "Party asked to wait");
    expect(await reservedFor(no)).toBe("0.000");
    expect((await book(so)).to_plan_kg).toBe("500.000");
    await call(salesHead, "close_sales_order", so, "Party cancelled");
    expect((await book(so)).status).toBe("closed");
  });

  test("loading is reversed before the invoice, never after", async () => {
    const { s, so } = await ready("300");
    const d = await call(sales, "plan_dispatch", so, U1.id, "300", inDays(1), null, null);
    await call(dispatch, "load_dispatch", d, [{ location_id: s.location, kg: "300" }], "V1", null, null, null);
    expect((await book(so)).status).toBe("closed");
    const move = (await one("SELECT movement_id FROM dispatch_lines WHERE dispatch_id = $1", d)).movement_id;
    await call(mgmt, "reverse_movement", move, "Wrong vehicle");
    expect(await dispatchOf(d)).toMatchObject({ status: "cancelled" });
    expect(await book(so)).toMatchObject({ status: "open", balance_kg: "300.000", dispatched_kg: "0.000" });
    expect(await kgAt(s.location)).toBe("2000.000");

    const d2 = await call(sales, "plan_dispatch", so, U1.id, "100", inDays(1), null, null);
    await call(dispatch, "load_dispatch", d2, [{ location_id: s.location, kg: "100" }], "V2", null, null, null);
    await call(accounts, "invoice_dispatch", d2, `INV-R${d2}`, null, null);
    const move2 = (await one("SELECT movement_id FROM dispatch_lines WHERE dispatch_id = $1", d2)).movement_id;
    await refused(call(mgmt, "reverse_movement", move2, "Too late"), "RC008", /customer return/);
  });

  // Their notes: "there may be cases where multiple products are to be sent in one invoice only".
  test("one invoice covers several products, but only for one party, on one vehicle, with one date", async () => {
    const [a, b, c] = [await loaded("V-3"), await loaded("V 3"), await loaded("V4")];
    const other = party;
    party = await insert("INSERT INTO parties (name, state) VALUES ($1, 'Gujarat')", `Other ${Date.now()}`);
    const d = await loaded("V3").finally(() => (party = other));
    await call(accounts, "invoice_dispatch", a, `INV-M${a}`, inDays(0), null);
    await refused(call(accounts, "invoice_dispatch", b, `inv-m${a}`, inDays(-1), null), "RC008", /Enter the same date/);
    await call(accounts, "invoice_dispatch", b, `inv-m${a}`, inDays(0), null);
    await refused(call(accounts, "invoice_dispatch", c, `INV-M${a}`, inDays(0), null), "RC008", /already on another dispatch/);
    await refused(call(accounts, "invoice_dispatch", d, `INV-M${a}`, inDays(0), null), "RC008", /already on another dispatch/);
  });

  // Their notes: Dispatch, Accounts and Sales can all enter the invoice number.
  test("Accounts, Dispatch, Sales and Management can enter the invoice; nobody else", async () => {
    for (const who of [accounts, dispatch, sales, salesHead, mgmt]) {
      const d = await loaded("V5");
      await call(who, "invoice_dispatch", d, `INV-W${d}`, null, null);
      expect((await dispatchOf(d)).status).toBe("invoiced");
    }
    const d = await loaded("V5");
    for (const who of [security, rmIncharge, fgHead]) await refused(call(who, "invoice_dispatch", d, "INV-X", null, null), "RC007");
  });

  test("Sales or Dispatch can change the unit before loading, and the change is kept", async () => {
    const { so } = await ready("100");
    const d = await call(sales, "plan_dispatch", so, U1.id, "50", inDays(1), null, null);
    await refused(call(accounts, "change_dispatch_unit", d, U2.id, "Stock is there"), "RC007");
    await refused(call(dispatch, "change_dispatch_unit", d, U1.id, "Same"), "RC008", /already goes from/);
    await call(dispatch, "change_dispatch_unit", d, U2.id, "Stock is there");
    expect((await dispatchOf(d)).godown_id).toBe(U2.id);
    expect(await one("SELECT from_godown_id, to_godown_id, reason FROM dispatch_unit_changes WHERE dispatch_id = $1", d))
      .toEqual({ from_godown_id: U1.id, to_godown_id: U2.id, reason: "Stock is there" });
    await refused(call(sales, "change_dispatch_unit", await loaded("V6"), U2.id, "Too late"), "RC008", /not planned/);
  });

  // Their notes: Units 1 and 2 have a guard; at Unit 3 the Dispatch Incharge clears the gate.
  test("Dispatch lets a vehicle out only of a unit that has no guard", async () => {
    const d = await loaded("V7");
    await call(accounts, "invoice_dispatch", d, `INV-G${d}`, null, null);
    await refused(call(dispatch, "let_out_dispatch", d, "V7", null), "RC007", /Letting a vehicle out of/);
    await owner.query("UPDATE godowns SET has_guard = false WHERE id = $1", [U1.id]);
    await refused(call(sales, "let_out_dispatch", d, "V7", null), "RC007");
    await call(dispatch, "let_out_dispatch", d, "V7", null).finally(() => owner.query("UPDATE godowns SET has_guard = true WHERE id = $1", [U1.id]));
    expect((await dispatchOf(d)).status).toBe("gone");
  });

  test("Management can do every step alone", async () => {
    const { s, so } = await ready("100");
    const d = await call(mgmt, "plan_dispatch", so, U1.id, "100", inDays(0), null, null);
    await call(mgmt, "load_dispatch", d, [{ location_id: s.location, kg: "100" }], "V8", null, null, null);
    await call(mgmt, "invoice_dispatch", d, `INV-A${d}`, null, null);
    expect(await call(mgmt, "let_out_dispatch", d, "V8", null)).toMatch(/^GP-/);
  });
});

describe("alerts", () => {
  test("an order past its date, and a dispatch not loaded on its day", async () => {
    const item = await makeItem("FG");
    const so = await order(sales, item, "100", inDays(2));
    const no = (await book(so)).so_no;
    const d = await call(sales, "plan_dispatch", so, U1.id, "50", inDays(1), null, null);
    expect(await one("SELECT count(*)::int AS n FROM sales_alerts WHERE ref = $1", no)).toEqual({ n: 0 });
    await owner.query("UPDATE sales_orders SET dispatch_by = current_date - 2 WHERE id = $1", [so]);
    await owner.query("UPDATE dispatches SET planned_date = current_date - 1 WHERE id = $1", [d]);
    expect((await one("SELECT message FROM sales_alerts WHERE kind = 'order_late' AND ref = $1", no)).message).toMatch(/100 kg of .* was to go by/);
    expect(await one("SELECT kind FROM sales_alerts WHERE ref = (SELECT dispatch_no FROM dispatches WHERE id = $1)", d)).toEqual({ kind: "not_loaded" });
  });

  test("2 hours without an invoice, and 12 hours at the gate", async () => {
    const d = await loaded("V9");
    const kinds = async () => (await app.query("SELECT kind FROM sales_alerts WHERE ref = (SELECT dispatch_no FROM dispatches WHERE id = $1)", [d])).rows.map((r) => r.kind);
    expect(await kinds()).toEqual([]);
    await owner.query("UPDATE dispatches SET planned_at = now() - interval '121 minutes' WHERE id = $1", [d]);
    expect(await kinds()).toEqual(["not_invoiced"]);
    await call(accounts, "invoice_dispatch", d, `INV-H${d}`, null, null);
    expect(await kinds()).toEqual([]);
    await owner.query("UPDATE dispatches SET invoiced_at = now() - interval '721 minutes' WHERE id = $1", [d]);
    expect(await kinds()).toEqual(["at_gate"]);
  });
});
