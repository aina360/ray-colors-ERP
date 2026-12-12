// The 16 acceptance tests from section 12 of the build guide, in order, run as rc_app.
import { afterAll, beforeAll, expect, test } from "vitest";
import { app, as, at, call, closePools, kgAt, locationOf, makeGodown, makeItem, makeUser, makeWorkOrder, one, owner, refused, stock } from "./helpers.js";

let incharge: string, rmHead: string, prodHead: string, qcHead: string, mgmt: string;
let A: { id: string; bays: string[] }, B: { id: string; bays: string[] };

beforeAll(async () => {
  [incharge, rmHead, prodHead, qcHead, mgmt] = await Promise.all(
    ["RM_INCHARGE", "RM_HEAD", "PROD_HEAD", "QC_HEAD", "MANAGEMENT"].map((p) => makeUser(p)),
  ) as [string, string, string, string, string];
  A = await makeGodown();
  B = await makeGodown();
});
afterAll(async () => {
  // Whatever the tests did, every balance must still equal its own movements.
  const { rows } = await app.query("SELECT * FROM stock_mismatches");
  const transit = await one(`
    SELECT (SELECT coalesce(sum(CASE WHEN to_place = 'TRANSIT' THEN qty_kg ELSE -qty_kg END), 0)
              FROM movements WHERE 'TRANSIT' IN (from_place, to_place)) AS ledger,
           (SELECT coalesce(sum(in_transit_kg), 0) FROM in_transit_stock) AS lines`);
  await closePools();
  expect(rows).toEqual([]);
  expect(Number(transit.ledger)).toBe(Number(transit.lines));
});

const issue = (wo: string, loc: string, kg: string, override: string | null = null, by = incharge) =>
  call(by, "issue_material", wo, loc, kg, null, null, "Issue to production", override);

test("1 · issuing 80 kg from a location holding 60 is refused", async () => {
  const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "60" });
  const wo = await makeWorkOrder(prodHead);
  await refused(issue(wo, s.location, "80"), "RC001", /available 60\.000 kg, attempted 80\.000 kg/);
  expect(await kgAt(s.location)).toBe("60.000");
  expect((await app.query("SELECT 1 FROM material_issues WHERE work_order_id = $1", [wo])).rowCount).toBe(0);
});

test("2 · a lot holding 60 in A and 40 in B cannot issue 75 from A", async () => {
  const a = await stock({ by: rmHead, bay: A.bays[0]!, kg: "60" });
  const b = await stock({ by: rmHead, bay: B.bays[0]!, kg: "40", lot: a.lot, item: a.item });
  const wo = await makeWorkOrder(prodHead);
  await refused(issue(wo, a.location, "75"), "RC001", /available 60\.000 kg/);
  expect([await kgAt(a.location), await kgAt(b.location)]).toEqual(["60.000", "40.000"]);
});

test("3 · two sessions issuing 60 kg from 100 kg: exactly one succeeds", async () => {
  for (let round = 0; round < 10; round++) {
    const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "100" });
    const [w1, w2] = [await makeWorkOrder(prodHead), await makeWorkOrder(prodHead)];
    const r = await Promise.allSettled([issue(w1, s.location, "60"), issue(w2, s.location, "60")]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason.code).toBe("RC001");
    expect(await kgAt(s.location)).toBe("40.000");
  }
});

test("3b · the second session really waits for the first, even without the issue screen's own locks", async () => {
  const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "100" });
  // A purchase return touches no other shared row, so only the stock row's own lock can save it.
  const giveBack = "SELECT post_movement($1, 'SUPPLIER', 60, NULL, NULL, 'Wrong grade', 'purchase_return')";
  let second: Promise<unknown> | undefined;
  await as(rmHead, async (c) => {
    await c.query(giveBack, [s.location]);
    second = as(rmHead, (d) => d.query(giveBack, [s.location]));
    second.catch(() => {});
    await new Promise((r) => setTimeout(r, 300)); // first still uncommitted, second is blocked
    const waiting = await one("SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted");
    expect(waiting.n).toBeGreaterThan(0);
  });
  await refused(second!, "RC001", /available 40\.000 kg, attempted 60\.000 kg/);
  expect(await kgAt(s.location)).toBe("40.000");
});

async function sendTransfer(kg: string) {
  const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "1000" });
  const transfer = await call(incharge, "send_transfer", A.id, B.id, "GJ-23-X-1234",
    [{ location_id: s.location, dest_sub_location_id: B.bays[0], kg }], "Stock shift");
  const line = await one("SELECT id, send_movement_id FROM transfer_lines WHERE transfer_id = $1", transfer);
  return { ...s, transfer, line: line.id as string, send: line.send_movement_id as string };
}

test("4 · 500 kg sent but not received is in transit and in no godown", async () => {
  const t = await sendTransfer("500");
  expect(await kgAt(t.location)).toBe("500.000");
  expect((await app.query("SELECT 1 FROM stock_locations WHERE lot_id = $1 AND godown_id = $2", [t.lot, B.id])).rowCount).toBe(0);
  expect(await one("SELECT total_kg, in_transit_kg FROM item_stock WHERE item_id = $1", t.item))
    .toEqual({ total_kg: "500.000", in_transit_kg: "500.000" });
});

test("5 · receiving 497 of 500 kg shows a 3 kg shortfall and empties transit", async () => {
  const t = await sendTransfer("500");
  await refused(call(incharge, "receive_transfer", t.transfer, [{ line_id: t.line, kg: "497" }]), "RC008", /shortfall is mandatory/);
  await call(incharge, "receive_transfer", t.transfer, [{ line_id: t.line, kg: "497", note: "One bag torn" }]);
  expect(await kgAt(await locationOf(t.lot, B.bays[0]!))).toBe("497.000");
  expect(await one("SELECT variance_kg, status FROM transfer_lines WHERE id = $1", t.line)).toEqual({ variance_kg: "3.000", status: "received" });
  expect(await one("SELECT in_transit_kg FROM item_stock WHERE item_id = $1", t.item)).toEqual({ in_transit_kg: "0" });
});

test("6 · reversing any movement restores balances exactly and keeps both records", async () => {
  const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "1026" });
  expect(await at(s.location)).toEqual({ qty_kg: "1026.000", bag_count: 42, loose_kg: "1.000" });
  const before = await at(s.location);
  const wo = await makeWorkOrder(prodHead);
  const undo = (m: string) => call(rmHead, "reverse_movement", m, "Entered by mistake");

  const movements: Record<string, () => Promise<string>> = {
    issue: async () => (await one("SELECT movement_id FROM material_issues WHERE id = $1", await issue(wo, s.location, "30"))).movement_id,
    bayChange: () => call(incharge, "post_movement", s.location, "RM", "300.5", null, null, "Tidying", "relocation", null, A.bays[1]),
    poolChange: () => call(incharge, "post_movement", s.location, "SCRAP", "12.345", null, null, "Damaged", "reclassify", null, A.bays[0]),
    purchaseReturn: () => call(incharge, "post_movement", s.location, "SUPPLIER", "1026", null, null, "Wrong grade", "purchase_return"),
    correction: async () => (await one("SELECT movement_id FROM corrections WHERE id = $1",
      await call(rmHead, "raise_correction", s.lot, A.bays[0], "1100.25", 45, "0.25", "Found behind the rack"))).movement_id,
    transferSend: async () => (await one("SELECT send_movement_id FROM transfer_lines WHERE transfer_id = $1",
      await call(incharge, "send_transfer", A.id, B.id, null, [{ location_id: s.location, dest_sub_location_id: B.bays[0], kg: "77" }], "Shift"))).send_movement_id,
  };
  for (const [name, post] of Object.entries(movements)) {
    const id = await post();
    expect(await at(s.location), name).not.toEqual(before);
    const reversal = await undo(id);
    expect(await at(s.location), name).toEqual(before);
    expect(await one("SELECT is_reversal, reverses_movement_id FROM movements WHERE id = $1", reversal))
      .toEqual({ is_reversal: true, reverses_movement_id: id });
    expect((await app.query("SELECT 1 FROM movements WHERE id = $1", [id])).rowCount).toBe(1);
    await refused(undo(id), "RC008", /already been reversed/);
    await refused(undo(reversal), "RC008", /itself a reversal/);
  }
});

test("6b · reversing a receipt puts the whole quantity back in transit, then the send can be undone", async () => {
  const t = await sendTransfer("500");
  await call(incharge, "receive_transfer", t.transfer, [{ line_id: t.line, kg: "497", note: "Short" }]);
  const { receive_movement_id } = await one("SELECT receive_movement_id FROM transfer_lines WHERE id = $1", t.line);
  await refused(call(rmHead, "reverse_movement", t.send, "Wrong challan"), "RC008", /reverse the receipt first/);
  await call(rmHead, "reverse_movement", receive_movement_id, "Miscounted");
  expect(await one("SELECT total_kg, in_transit_kg FROM item_stock WHERE item_id = $1", t.item)).toEqual({ total_kg: "500.000", in_transit_kg: "500.000" });
  await call(rmHead, "reverse_movement", t.send, "Wrong challan");
  expect(await kgAt(t.location)).toBe("1000.000");
  expect(await one("SELECT status FROM transfers WHERE id = $1", t.transfer)).toEqual({ status: "cancelled" });
});

test("7 · Quarantine never reaches production", async () => {
  const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "500", pool: "QUARANTINE" });
  const wo = await makeWorkOrder(prodHead);
  await refused(issue(wo, s.location, "10"), "RC002", /Quarantine cannot go to Production/);
  await refused(call(mgmt, "post_movement", s.location, "PRODUCTION", "10", null, null, "Urgent", "issue"), "RC002");
  await refused(call(rmHead, "reserve", wo, s.item, "10", "QUARANTINE"), "RC002");
  expect(await kgAt(s.location)).toBe("500.000");
});

test("8 · Scrap leaves only by sale", async () => {
  const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "200", pool: "SCRAP" });
  const wo = await makeWorkOrder(prodHead);
  const { rows } = await app.query("SELECT code, is_pool FROM places WHERE code NOT IN ('SCRAP', 'SALE')");
  for (const p of rows) {
    for (const doc of ["reclassify", "issue", "sale", "correction", "transfer", "relocation"]) {
      await refused(call(mgmt, "post_movement", s.location, p.code, "10", null, null, "Try", doc, null, p.is_pool ? A.bays[1] : null), "RC002");
    }
  }
  await refused(issue(wo, s.location, "10", null, mgmt), "RC002");
  await call(mgmt, "post_movement", s.location, "SALE", "50", null, null, "Scrap sale", "sale");
  expect(await kgAt(s.location)).toBe("150.000");
});

async function countOne(bookKg: string, countedKg: string) {
  const [g, item] = [await makeGodown(1), await makeItem()];
  await stock({ by: rmHead, bay: g.bays[0]!, kg: bookKg, item });
  // The sample is random, so keep generating rounds until this item is drawn.
  for (let i = 0; i < 200; i++) {
    const head = i % 2 ? qcHead : prodHead;
    const last = (await app.query("SELECT assigned_head_id FROM audit_rounds ORDER BY id DESC LIMIT 1")).rows[0];
    const counter = last?.assigned_head_id === head ? (head === qcHead ? prodHead : qcHead) : head;
    const round = await call(mgmt, "create_audit_round", "15", counter);
    const hit = (await app.query("SELECT id FROM audit_items WHERE round_id = $1 AND item_id = $2", [round, item])).rows[0];
    if (!hit) continue;
    await call(counter, "record_count", hit.id, null, null, countedKg);
    return one("SELECT abs(gap_kg) AS gap, tolerance_kg::numeric(14,3) AS tolerance, is_mismatch FROM audit_items WHERE id = $1", hit.id);
  }
  throw new Error("item was never sampled");
}

test("9 · 8,418.5 counted against 8,420 is within the 5 kg cap", async () => {
  expect(await countOne("8420", "8418.5")).toEqual({ gap: "1.500", tolerance: "5.000", is_mismatch: false });
});

test("10 · 142 counted against 145.5 is a mismatch", async () => {
  expect(await countOne("145.5", "142")).toEqual({ gap: "3.500", tolerance: "0.355", is_mismatch: true });
});

test("11-13 · reserve 500, issue 200, cancel: 300 released with the reason", async () => {
  const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "800" });
  const wo = await makeWorkOrder(prodHead);
  const position = () => one("SELECT total_kg, reserved_kg, free_kg FROM item_stock WHERE item_id = $1 AND pool = 'RM'", s.item);
  const moves = async () => (await one("SELECT count(*)::int AS n FROM movements WHERE item_id = $1", s.item)).n;

  const movesBefore = await moves();
  const id = await call(prodHead, "reserve", wo, s.item, "500");
  expect(await position()).toEqual({ total_kg: "800.000", reserved_kg: "500.000", free_kg: "300.000" });
  expect(await moves()).toBe(movesBefore);
  expect(await one("SELECT open_kg, wo_no IS NOT NULL AS named FROM open_reservations WHERE reservation_id = $1", id)).toEqual({ open_kg: "500.000", named: true });

  await issue(wo, s.location, "200");
  expect(await one("SELECT consumed_kg, open_kg, status FROM reservations WHERE id = $1", id)).toEqual({ consumed_kg: "200.000", open_kg: "300.000", status: "open" });
  expect(await position()).toEqual({ total_kg: "600.000", reserved_kg: "300.000", free_kg: "300.000" });

  await refused(call(prodHead, "end_work_order", wo, "cancelled", "  "), "RC008", /Reason is mandatory/);
  await call(prodHead, "end_work_order", wo, "cancelled", "Customer withdrew the order");
  expect(await one("SELECT released_kg, open_kg, status, release_reason FROM reservations WHERE id = $1", id))
    .toEqual({ released_kg: "300.000", open_kg: "0.000", status: "released", release_reason: "Customer withdrew the order" });
  expect((await position()).free_kg).toBe("600.000");
});

test("14 · 1,000 lot numbers at speed, with failures mixed in: no duplicates, no gaps", async () => {
  const product = await makeItem("FG");
  const first = Number((await one("SELECT last_number FROM lot_counters WHERE series = 'production'")).last_number);
  let made = 0;
  const worker = async (n: number) => {
    for (let i = 0; i < 50; i++) {
      await call(prodHead, "create_work_order", product, "100").then(() => made++);
      if ((n + i) % 5 === 0) {
        // takes a number, then fails: the number must go back
        await as(prodHead, async (c) => {
          await c.query("SELECT create_work_order($1, 100)", [product]);
          throw new Error("rolled back on purpose");
        }).catch(() => {});
      }
    }
  };
  await Promise.all(Array.from({ length: 20 }, (_, n) => worker(n)));
  expect(made).toBe(1000);
  const r = await one(`SELECT count(*)::int AS n, count(DISTINCT lot_no)::int AS distinct_n, min(lot_no::int) AS lo, max(lot_no::int) AS hi,
    bool_and(lot_no ~ '^[0-9]{5}$') AS five_digits FROM work_orders WHERE product_id = $1`, product);
  expect(r).toEqual({ n: 1000, distinct_n: 1000, lo: first + 1, hi: first + 1000, five_digits: true });
});

test("14b · the lot counter is safe on its own, without the work order around it", async () => {
  const last = async () => (await one("SELECT last_number FROM lot_counters WHERE series = 'purchase'")).last_number as number;
  const first = await last();
  const numbers = await Promise.all(Array.from({ length: 1000 }, async () =>
    (await owner.query("SELECT allocate_lot_no('purchase') AS n")).rows[0].n as string));
  expect(new Set(numbers).size).toBe(1000);
  expect(await last()).toBe(first + 1000);
  await refused(app.query("SELECT allocate_lot_no()"), "42501"); // a number without a lot would be a gap
});

test("15 · nothing can be deleted, by the app or by the owner", async () => {
  const { rows } = await owner.query("SELECT relname AS t FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname <> 'schema_migrations'");
  expect(rows.length).toBeGreaterThan(20);
  for (const { t } of rows) {
    await refused(app.query(`DELETE FROM ${t}`), "42501");
    await refused(app.query(`TRUNCATE ${t} CASCADE`), "42501");
    await refused(owner.query(`TRUNCATE ${t} CASCADE`), "RC006");
    const guards = await one("SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid = $1::regclass AND tgname IN ('no_delete', 'no_truncate') AND tgenabled = 'O'", t);
    expect(guards.n, `${t} must be protected`).toBe(2);
  }
  await refused(owner.query("DELETE FROM movements"), "RC006");
  await refused(owner.query("DELETE FROM stock_locations"), "RC006");
});

test("16 · moving a lot between godowns does not change its age", async () => {
  const t = await sendTransfer("1000");
  const age = () => app.query("SELECT DISTINCT age_days, origin_date::text FROM stock_position WHERE lot_id = $1", [t.lot]);
  await call(incharge, "receive_transfer", t.transfer, [{ line_id: t.line, kg: "1000" }]);
  const { rows } = await age();
  expect(rows).toHaveLength(1);
  expect(rows[0].origin_date).toBe((await one("SELECT origin_date::text FROM stock_lots WHERE id = $1", t.lot)).origin_date);
  expect(rows[0].age_days).toBeGreaterThanOrEqual(99);
});
