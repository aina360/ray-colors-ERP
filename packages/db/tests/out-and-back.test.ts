// Material that leaves and is expected back: job work (ITC-04) and returnables.
// While away it stays Ray Colors' stock, in "Out to come back", and returns to the same lot.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { app, as, call, closePools, insert, owner, kgAt, makeGodown, makeUser, one, refused, stock } from "./helpers.js";

let rmIncharge: string, fgIncharge: string, rmHead: string, mgmt: string;
let G: { id: string; bays: string[] };
let worker: string;

beforeAll(async () => {
  [rmIncharge, fgIncharge, rmHead, mgmt] = (await Promise.all(
    ["RM_INCHARGE", "FG_INCHARGE", "RM_HEAD", "MANAGEMENT"].map((p) => makeUser(p)),
  )) as [string, string, string, string];
  G = await makeGodown();
  worker = await insert("INSERT INTO job_workers (name, gstin, state) VALUES ($1, '24AAAAA0000A1Z5', 'Gujarat')", `Worker ${Date.now()}`);
});
afterAll(async () => {
  const { rows } = await app.query("SELECT * FROM stock_mismatches");
  const value = await app.query("SELECT (SELECT sum(value) FROM stock_valuation) AS a, (SELECT value FROM stock_value_from_movements) AS b");
  await closePools();
  expect(rows).toEqual([]);
  expect(Number(value.rows[0].a)).toBeCloseTo(Number(value.rows[0].b), 2);
});

const inAWeek = () => new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
const jobWork = (by: string, lines: unknown[], back = inAWeek()) =>
  call(by, "send_outward", "job_work", worker, null, "CH-77", "PO-9", "Pulverising", "Own tempo", "GJ01AB1234", back, lines);
const line = async (outward: string) => one("SELECT * FROM outward_balances WHERE outward_id = $1", outward);

describe("sending out", () => {
  test("job work leaves the bay but still counts as stock, at its value", async () => {
    const s = await stock({ by: rmHead, bay: G.bays[0]!, kg: "500", cost: "120.0000" });
    const id = await jobWork(rmIncharge, [{ location_id: s.location, kg: "200", hsn: "3206" }]);
    expect(await kgAt(s.location)).toBe("300.000");
    const b = await line(id);
    expect(b).toMatchObject({ kind: "job_work", away_kg: "200.000", value_rs: "24000.00", hsn_code: "3206", challan_no: "CH-77" });
    expect(b.outward_no).toMatch(/^OUT-\d{5}$/);
    expect((await one("SELECT away_kg, total_kg FROM item_stock WHERE item_id = $1 AND pool = 'RM'", s.item)))
      .toEqual({ away_kg: "200.000", total_kg: "300.000" });
    expect(Number((await one("SELECT value FROM stock_valuation WHERE outside = 'Out to come back' AND pool = 'RM'")).value)).toBeGreaterThanOrEqual(24000);
    expect((await one("SELECT stock_at FROM trace_forward($1)", (await one("SELECT lot_no FROM stock_lots WHERE id = $1", s.lot)).lot_no)).stock_at)
      .toMatch(/Out to come back OUT-\d+ \(Worker .*\): 200\.000 kg/);
  });

  test("an incharge sends only from pools they keep; Quarantine never goes out", async () => {
    const fg = await stock({ by: rmHead, bay: G.bays[0]!, kg: "100", pool: "FG" });
    await refused(jobWork(rmIncharge, [{ location_id: fg.location, kg: "10" }]), "RC007");
    const q = await stock({ by: rmHead, bay: G.bays[0]!, kg: "100", pool: "QUARANTINE" });
    await refused(jobWork(rmHead, [{ location_id: q.location, kg: "10" }]), "RC002");
  });

  test("a returnable needs where it goes, why, and a date not in the past", async () => {
    const s = await stock({ by: rmHead, bay: G.bays[0]!, kg: "100", pool: "FG" });
    const send = (party: string | null, purpose: string | null, back: string) =>
      call(fgIncharge, "send_outward", "returnable", null, party, null, null, purpose, null, null, back, [{ location_id: s.location, kg: "5" }]);
    await refused(send(null, "Lab test", inAWeek()), "RC008");
    await refused(send("Test Lab", " ", inAWeek()), "RC008");
    await refused(send("Test Lab", "Lab test", "2020-01-01"), "RC008", /past/);
    const id = await send("Test Lab", "Lab test", inAWeek());
    expect(await line(id)).toMatchObject({ kind: "returnable", party: "Test Lab", job_worker_id: null });
  });

  test("job work needs a job worker from the list", async () => {
    const s = await stock({ by: rmHead, bay: G.bays[0]!, kg: "100" });
    await refused(call(rmIncharge, "send_outward", "job_work", null, "Someone", null, null, "Grinding", null, null, inAWeek(),
      [{ location_id: s.location, kg: "5" }]), "RC008", /job worker/);
  });
});

describe("coming back", () => {
  test("part now, part later, with process loss; it returns to the same lot", async () => {
    const s = await stock({ by: rmHead, bay: G.bays[0]!, kg: "500" });
    const id = await jobWork(rmIncharge, [{ location_id: s.location, kg: "300" }]);
    const l = await line(id);
    await call(rmIncharge, "receive_outward", l.line_id, "200", null, null, G.bays[1], "JW-1", null, null);
    expect(await one("SELECT qty_kg FROM stock_locations WHERE lot_id = $1 AND sub_location_id = $2", s.lot, G.bays[1]))
      .toEqual({ qty_kg: "200.000" });
    expect((await line(id)).away_kg).toBe("100.000");

    await refused(call(rmIncharge, "receive_outward", l.line_id, "90", null, null, G.bays[1], "JW-2", "20", "Dust"), "RC008", /Only 100\.000 kg/);
    await refused(call(rmIncharge, "receive_outward", l.line_id, "95", null, null, G.bays[1], "JW-2", "5", null), "RC008");
    await call(rmIncharge, "receive_outward", l.line_id, "95", null, null, G.bays[1], "JW-2", "5", "Dust lost in grinding");
    expect(await line(id)).toMatchObject({ received_kg: "295.000", loss_kg: "5.000", away_kg: "0.000" });

    const itc = (await app.query("SELECT direction, kg FROM itc04_register WHERE outward_no = $1 ORDER BY direction, kg", [l.outward_no])).rows;
    expect(itc).toEqual([
      { direction: "process loss", kg: "5.000" }, { direction: "received", kg: "95.000" },
      { direction: "received", kg: "200.000" }, { direction: "sent", kg: "300.000" },
    ]);
    await refused(call(rmIncharge, "receive_outward", l.line_id, "1", null, null, G.bays[1], null, null, null), "RC008", /Nothing is still out/);
  });

  test("closing writes off what is still away, and only a head may", async () => {
    const s = await stock({ by: rmHead, bay: G.bays[0]!, kg: "100" });
    const id = await jobWork(rmIncharge, [{ location_id: s.location, kg: "60" }]);
    await call(rmIncharge, "receive_outward", (await line(id)).line_id, "50", null, null, G.bays[0], null, null, null);
    await refused(call(rmIncharge, "close_outward", id, "Worker kept the rest"), "RC007");
    expect(await call(rmHead, "close_outward", id, "Worker kept the rest")).toBe("10.000");
    expect(await line(id)).toMatchObject({ written_off_kg: "10.000", away_kg: "0.000" });
    expect((await one("SELECT closed_at FROM outwards WHERE id = $1", id)).closed_at).not.toBeNull();
    await refused(call(rmHead, "close_outward", id, "Again"), "RC008", /already closed/);
  });

  test("past its date it shows as an overdue alert", async () => {
    const s = await stock({ by: rmHead, bay: G.bays[0]!, kg: "100" });
    const id = await jobWork(rmIncharge, [{ location_id: s.location, kg: "40" }]);
    const no = (await line(id)).outward_no;
    expect(await one("SELECT count(*)::int AS n FROM store_alerts WHERE ref = $1", no)).toEqual({ n: 0 });
    await owner.query("UPDATE outwards SET outward_date = current_date - 30, expected_back = current_date - 1 WHERE id = $1", [id]);
    expect((await one("SELECT kind, message FROM store_alerts WHERE ref = $1", no)))
      .toMatchObject({ kind: "outward_overdue", message: expect.stringMatching(/^40 kg still with Worker/) });
  });
});

describe("reversing", () => {
  test("a receipt goes back out; the sending can be reversed only once nothing came back", async () => {
    const s = await stock({ by: rmHead, bay: G.bays[0]!, kg: "100" });
    const id = await jobWork(rmIncharge, [{ location_id: s.location, kg: "40" }]);
    const l = await line(id);
    await call(rmIncharge, "receive_outward", l.line_id, "30", null, null, G.bays[0], null, null, null);
    const send = (await one("SELECT send_movement_id FROM outward_lines WHERE id = $1", l.line_id)).send_movement_id;
    await refused(call(mgmt, "reverse_movement", send, "Wrong lot"), "RC008", /Reverse what came back first/);

    const receipt = await one("SELECT movement_id FROM outward_receipts WHERE outward_line_id = $1", l.line_id);
    await call(mgmt, "reverse_movement", receipt.movement_id, "Entered against the wrong outward");
    expect((await line(id)).away_kg).toBe("40.000");

    await call(mgmt, "reverse_movement", send, "Never left");
    expect(await kgAt(s.location)).toBe("100.000");
    expect((await app.query("SELECT 1 FROM outward_balances WHERE outward_id = $1", [id])).rowCount).toBe(0);
  });
});

describe("job workers", () => {
  test("only a head adds one; the GSTIN must look like one", async () => {
    const add = (by: string, gstin: string) =>
      as(by, (c) => c.query("INSERT INTO job_workers (name, gstin, state) VALUES ($1, $2, 'Gujarat')", [`JW ${gstin} ${by}`, gstin]));
    await refused(add(rmIncharge, "24AAAAA0000A1Z5"), "RC007");
    await refused(add(rmHead, "not-a-gstin"), "23514");
    await add(rmHead, "24AAAAA0000A1Z5");
  });
});
