// Section 4 ("rules that cannot be bypassed") and the decisions in docs/decisions.md,
// attacked over a raw rc_app connection.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { app, as, at, call, closePools, kgAt, locationOf, makeGodown, makeItem, makeUser, makeWorkOrder, one, owner, refused, stock } from "./helpers.js";

let incharge: string, fgIncharge: string, rmHead: string, prodHead: string, qcHead: string, techHead: string, mgmt: string;
let A: { id: string; bays: string[] }, B: { id: string; bays: string[] };

beforeAll(async () => {
  [incharge, fgIncharge, rmHead, prodHead, qcHead, techHead, mgmt] = (await Promise.all(
    ["RM_INCHARGE", "FG_INCHARGE", "RM_HEAD", "PROD_HEAD", "QC_HEAD", "TECH_HEAD", "MANAGEMENT"].map((p) => makeUser(p)),
  )) as [string, string, string, string, string, string, string];
  A = await makeGodown();
  B = await makeGodown();
});
afterAll(async () => {
  const { rows } = await app.query("SELECT * FROM stock_mismatches");
  await closePools();
  expect(rows).toEqual([]);
});

describe("raw rc_app connection", () => {
  test("cannot write any stock table, even inside a user's transaction", async () => {
    const masters = ["godowns", "sub_locations", "items", "washing_categories", "job_workers", "parties", "positions", "app_users", "suppliers"];
    const { rows } = await app.query(`SELECT relname AS t FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'`);
    for (const { t } of rows) {
      const p = await one("SELECT has_table_privilege('rc_app', $1, 'INSERT') AS i, has_any_column_privilege('rc_app', $1, 'UPDATE') AS u, has_table_privilege('rc_app', $1, 'DELETE, TRUNCATE') AS d", t);
      expect(p, t).toEqual({ i: masters.includes(t), u: masters.includes(t), d: false });
    }
    await refused(as(mgmt, (c) => c.query("UPDATE stock_locations SET qty_kg = 999")), "42501");
  });

  test("can execute only the public functions, never an internal one", async () => {
    const { rows } = await app.query(`SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND has_function_privilege('rc_app', oid, 'EXECUTE') ORDER BY 1`);
    expect(rows.map((r) => r.proname)).toEqual([
      "add_crm_document", "add_crm_document_part", "add_crm_follow_up", "add_lab_request_test", "add_lot_tag", "add_opening_lines", "adjust_sales_order", "adjust_work_order", "allocate_lab_test", "approve_correction", "approve_opening_balance", "approve_pay_run",
      "begin_sign_in", "cancel_dispatch", "cancel_lab_request", "change_dispatch_unit", "change_password", "clear_audit_round", "close_outward", "close_sales_order", "correct_lab_reading",
      "create_audit_round", "create_sales_order", "create_work_order", "crm_activities_for_me", "crm_associates_for_me", "crm_campaigns_for_me", "crm_contacts_for_me", "crm_customers_for_me", "crm_deals_for_me", "crm_document_file", "crm_documents_for_me", "crm_leads_for_me", "crm_products_for_me",
      "crm_quote_lines_for_me", "crm_quotes_for_me", "crm_timeline_for_me", "crm_waiting", "drop_lab_request_test", "end_session", "end_work_order", "finish_crm_follow_up", "finish_lab_test", "flag_non_moving", "give_sign_in",
      "import_pay_employees", "invoice_dispatch", "issue_material", "issue_materials", "lab_tests_for_me", "let_out_dispatch", "load_dispatch", "lock_lab_report", "log_crm_activity", "lot_ledger", "make_crm_customer", "mark_pay_paid",
      "move_crm_deal", "move_crm_quote", "move_lab_test", "pay_advances_for_me", "pay_changes_for_me", "pay_companies_for_me", "pay_employees_for_me", "pay_lines_for_me", "pay_runs_for_me", "pay_settings_for_me", "pay_sheet",
      "pay_waiting", "plan_dispatch", "post_movement", "qc_decide", "raise_correction", "raise_lab_request", "receive_customer_return", "receive_goods", "receive_outward", "receive_transfer",
      "record_count", "record_work_order_output", "reject_correction", "release_lab_request", "release_reservations", "remove_crm_document", "remove_opening_line", "reserve", "retest_lab_request", "return_material",
      "return_pay_run", "reverse_movement", "save_crm_associate", "save_crm_associate_contact", "save_crm_campaign", "save_crm_contact", "save_crm_deal", "save_crm_document", "save_crm_lead", "save_crm_quote", "save_lab_spec", "save_lab_test", "save_pay_advance", "save_pay_attendance", "save_pay_company", "save_pay_employee", "save_pay_settings", "send_outward",
      "send_transfer", "session_person", "set_crm_lead_status", "set_filler_free", "set_lab_reading", "set_last_lot_no", "standard_packing", "start_lab_test", "start_session", "submit_pay_run", "suppliers_for_me", "trace_back",
      "trace_forward", "update_work_order",
    ]);
  });

  test("rc_report can read and nothing else", async () => {
    const { rows } = await app.query(`SELECT relname AS t FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'v')
      AND has_table_privilege('rc_report', oid, 'INSERT, UPDATE, DELETE, TRUNCATE')`);
    expect(rows).toEqual([]);
    const f = await one(`SELECT count(*)::int AS n FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND has_function_privilege('rc_report', oid, 'EXECUTE')`);
    expect(f.n).toBe(0);
  });

  test("nothing works without a known, active user in the position they claim", async () => {
    const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "10" });
    const sql = "SELECT post_movement($1, 'SUPPLIER', 1, NULL, NULL, 'x', 'purchase_return')";
    await refused(app.query(sql, [s.location]), "RC007", /No user set/);
    await refused(as("999999", (c) => c.query(sql, [s.location])), "RC007");
    await refused(as(incharge, async (c) => {
      await c.query("SELECT set_config('app.position_id', (SELECT id::text FROM positions WHERE position_code = 'MANAGEMENT'), true)");
      await c.query(sql, [s.location]);
    }), "RC007", /does not hold position/);
  });
});

describe("write-once facts", () => {
  test("cost, origin date and history cannot be rewritten even by the schema owner", async () => {
    const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "10" });
    await refused(owner.query("UPDATE stock_lots SET cost_per_kg = 1 WHERE id = $1", [s.lot]), "RC006", /write-once/);
    await refused(owner.query("UPDATE stock_lots SET origin_date = current_date WHERE id = $1", [s.lot]), "RC006", /never changes/);
    await refused(owner.query("UPDATE stock_lots SET pool = 'FG' WHERE id = $1", [s.lot]), "RC006");
    await refused(owner.query("UPDATE movements SET qty_kg = 1 WHERE id = $1", [s.movement]), "RC006");
  });

  test("purchased lots need a supplier batch number", async () => {
    const item = await makeItem();
    await refused(owner.query("SELECT _create_lot('QUARANTINE', $1, 'purchased', 10, current_date, '  ')", [item]), "RC008", /Supplier batch no. is mandatory/);
  });
});

describe("weights", () => {
  test("refuses more than 3 decimals, zero, negatives and NaN instead of rounding", async () => {
    const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "10" });
    for (const kg of ["1.2345", "0", "-5", "NaN", "Infinity"]) {
      await refused(call(incharge, "post_movement", s.location, "SUPPLIER", kg, null, null, "x", "purchase_return"), "RC008");
    }
    await refused(call(rmHead, "raise_correction", s.lot, A.bays[0], "NaN", 1, "0", "x"), "RC008");
    expect(await kgAt(s.location)).toBe("10.000");
  });

  test("0.1 + 0.2 is exactly 0.3", async () => {
    const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "0.1" });
    await stock({ by: rmHead, bay: A.bays[0]!, kg: "0.2", lot: s.lot, item: s.item });
    expect(await kgAt(s.location)).toBe("0.300");
  });

  test("standard packing matches the guide's example, and bags follow the kilograms", async () => {
    const item = await makeItem("FG", "25");
    expect(await one("SELECT * FROM standard_packing($1, 1026)", item).catch((e) => e.code)).toEqual({ full_bags: 41, loose_kg: "1.000", bag_count: 42 });
    const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "1026", item });
    await call(incharge, "post_movement", s.location, "SUPPLIER", "30", 2, "5", "x", "purchase_return"); // opens a full bag
    expect(await at(s.location)).toEqual({ qty_kg: "996.000", bag_count: 40, loose_kg: "21.000" });
  });

  test("a wrong bag count never blocks a correct weight", async () => {
    const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "100", bags: 4 });
    await call(incharge, "post_movement", s.location, "SUPPLIER", "60", 9, "0", "x", "purchase_return");
    expect(await at(s.location)).toMatchObject({ qty_kg: "40.000", bag_count: 0 });
  });
});

describe("pools", () => {
  test("part of a Quarantine lot can clear to RM and keeps number, cost, date and batch", async () => {
    const item = await makeItem();
    const { lot, loc } = await as(rmHead, async (c) => {
      const lot = (await c.query("SELECT _create_lot('QUARANTINE', $1, 'purchased', 142.5000, current_date - 5, 'SB-77') AS v", [item])).rows[0].v;
      await c.query("SELECT _move_in(_actor(), $1, 'SUPPLIER', $2, 5000, NULL, NULL, 'GRN', 'goods_inward', 'GRN-1')", [lot, A.bays[0]]);
      const loc = (await c.query("SELECT id FROM stock_locations WHERE lot_id = $1", [lot])).rows[0].id;
      await c.query("SELECT _move_out(_actor(), $1, 'RM', $2, 4000, NULL, NULL, 'QC pass', 'qc', 'GRN-1')", [loc, A.bays[0]]);
      return { lot, loc };
    }, owner);
    expect(await kgAt(loc)).toBe("1000.000");
    const { rows } = await app.query("SELECT pool, cost_per_kg, supplier_batch_no, origin_date::text, lot_no FROM stock_lots WHERE item_id = $1 ORDER BY pool", [item]);
    expect(rows.map((r) => r.pool)).toEqual(["QUARANTINE", "RM"]);
    expect({ ...rows[0], pool: 0 }).toEqual({ ...rows[1], pool: 0 });
    expect((await one("SELECT parent_lot_id FROM stock_lots WHERE item_id = $1 AND pool = 'RM'", item)).parent_lot_id).toBe(lot);
  });

  test("routes that need a document cannot be posted directly", async () => {
    const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "100" });
    await refused(call(mgmt, "post_movement", s.location, "ADJUSTMENT", "10", null, null, "Write off", "correction"), "RC002", /only through approve_correction/);
    await refused(call(mgmt, "post_movement", s.location, "PRODUCTION", "10", null, null, "x", "issue"), "RC002", /only through issue_material/);
    await refused(call(mgmt, "post_movement", s.location, "TRANSIT", "10", null, null, "x", "transfer"), "RC002", /only through send_transfer/);
    await refused(call(mgmt, "post_movement", s.location, "SUPPLIER", "10", null, null, "x", "made_up"), "RC002");
    await refused(call(mgmt, "post_movement", s.location, "RM", "10", null, null, "x", "relocation", null, B.bays[0]), "RC002", /Use a transfer/);
  });

  test("an incharge enters only for the pools of that position", async () => {
    const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "100" });
    await refused(call(fgIncharge, "post_movement", s.location, "SUPPLIER", "10", null, null, "x", "purchase_return"), "RC007", /does not handle RM/);
    const wo = await makeWorkOrder(prodHead);
    await refused(call(fgIncharge, "issue_material", wo, s.location, "10", null, null, "x"), "RC007");
    await refused(call(fgIncharge, "raise_correction", s.lot, A.bays[0], "90", null, null, "x"), "RC007");
  });
});

describe("corrections", () => {
  test("an incharge cannot approve their own, another incharge cannot either, a head can", async () => {
    const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "60" });
    const c = await call(incharge, "raise_correction", s.lot, A.bays[0], "80", null, null, "Counted 80");
    expect(await kgAt(s.location)).toBe("60.000");
    await refused(call(incharge, "approve_correction", c), "RC004");
    await refused(call(await makeUser("RM_INCHARGE"), "approve_correction", c), "RC007", /needs a head/);
    await refused(call(incharge, "raise_correction", s.lot, A.bays[0], "85", null, null, "Again"), "RC008", /already waiting/);

    // 10 kg leaves before approval: the +20 found still applies to what is there now
    const wo = await makeWorkOrder(prodHead);
    await call(incharge, "issue_material", wo, s.location, "10", null, null, "Issue");
    expect(await call(qcHead, "approve_correction", c)).toBe("posted");
    expect(await kgAt(s.location)).toBe("70.000");
    await refused(call(rmHead, "approve_correction", c), "RC008", /already posted/);
  });

  test("someone promoted to head still cannot approve what they raised, not even in raw SQL", async () => {
    const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "60" });
    const person = await makeUser("RM_INCHARGE");
    const c = await call(person, "raise_correction", s.lot, A.bays[0], "50", null, null, "Short");
    await owner.query("UPDATE app_users SET position_id = (SELECT id FROM positions WHERE position_code = 'RM_HEAD') WHERE id = $1", [person]);
    await refused(call(person, "approve_correction", c), "RC004");
    await refused(owner.query("UPDATE corrections SET approved_by = raised_by WHERE id = $1", [c]), "23514");
  });

  test("a head's own spot correction posts at once and shows in the difference register", async () => {
    const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "60" });
    await call(rmHead, "raise_correction", s.lot, A.bays[0], "55.5", null, null, "Spillage");
    expect(await kgAt(s.location)).toBe("55.500");
    expect(await one("SELECT found_kg, lost_kg, net_kg FROM difference_register WHERE item_id = $1", s.item)).toEqual({ found_kg: "0", lost_kg: "4.500", net_kg: "-4.500" });
  });

  test("stock found where the books show none, and a bag-only miscount, can both be corrected", async () => {
    const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "100", bags: 4 });
    await call(rmHead, "raise_correction", s.lot, A.bays[1], "25", 1, "0", "Found in the next bay");
    expect(await at(await locationOf(s.lot, A.bays[1]!))).toEqual({ qty_kg: "25.000", bag_count: 1, loose_kg: "0.000" });
    await call(rmHead, "raise_correction", s.lot, A.bays[0], "100", 5, "0", "Repacked into 20 kg bags");
    expect(await at(s.location)).toEqual({ qty_kg: "100.000", bag_count: 5, loose_kg: "0.000" });
  });

  test("a rejected correction changes nothing", async () => {
    const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "60" });
    const c = await call(incharge, "raise_correction", s.lot, A.bays[0], "10", null, null, "Looks short");
    await call(rmHead, "reject_correction", c, "Recounted, 60 is right");
    await refused(call(qcHead, "approve_correction", c), "RC008");
    expect(await kgAt(s.location)).toBe("60.000");
  });
});

describe("reservations", () => {
  const issue = (wo: string, loc: string, kg: string, why: string | null = null) =>
    call(incharge, "issue_material", wo, loc, kg, null, null, "Issue", why);

  test("material reserved for another work order warns, then allows with a reason and logs it", async () => {
    const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "500" });
    const [w1, w2] = [await makeWorkOrder(prodHead), await makeWorkOrder(prodHead)];
    const r = await call(prodHead, "reserve", w1, s.item, "400");
    await issue(w2, s.location, "100"); // the free 100 needs no reason
    const { wo_no } = await one("SELECT wo_no FROM work_orders WHERE id = $1", w1);
    await refused(issue(w2, s.location, "50"), "RC003", new RegExp(wo_no));
    expect(await kgAt(s.location)).toBe("400.000");
    await issue(w2, s.location, "50", "Urgent dispatch");
    expect(await one("SELECT kg, reason, issued_to_ref FROM reservation_overrides WHERE reservation_id = $1", r))
      .toEqual({ kg: "50.000", reason: "Urgent dispatch", issued_to_ref: (await one("SELECT wo_no FROM work_orders WHERE id = $1", w2)).wo_no });
    expect((await one("SELECT open_kg FROM reservations WHERE id = $1", r)).open_kg).toBe("400.000");
  });

  test("a lot pinned for one work order is protected even when the item has plenty free", async () => {
    const item = await makeItem();
    const pinned = await stock({ by: rmHead, bay: A.bays[0]!, kg: "100", item });
    await stock({ by: rmHead, bay: A.bays[1]!, kg: "900", item });
    const [w1, w2] = [await makeWorkOrder(prodHead), await makeWorkOrder(prodHead)];
    const r = await call(prodHead, "reserve", w1, item, "80", "RM", pinned.lot);
    await refused(issue(w2, pinned.location, "30"), "RC003");
    await issue(w2, pinned.location, "20");
    await issue(w1, pinned.location, "80"); // its own claim: no reason needed
    expect((await one("SELECT status FROM reservations WHERE id = $1", r)).status).toBe("consumed");
  });

  test("reversing an issue gives the reservation back, or releases it if the work order has ended", async () => {
    const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "500" });
    const wo = await makeWorkOrder(prodHead);
    const r = await call(prodHead, "reserve", wo, s.item, "200");
    const movementOf = async (i: string) => (await one("SELECT movement_id FROM material_issues WHERE id = $1", i)).movement_id;
    const state = () => one("SELECT consumed_kg, released_kg, open_kg FROM reservations WHERE id = $1", r);

    await call(rmHead, "reverse_movement", await movementOf(await issue(wo, s.location, "200")), "Wrong lot");
    expect(await state()).toEqual({ consumed_kg: "0.000", released_kg: "0.000", open_kg: "200.000" });

    const second = await movementOf(await issue(wo, s.location, "200"));
    await call(prodHead, "end_work_order", wo, "closed", "Done");
    await refused(issue(wo, s.location, "1"), "RC008", /is closed/);
    await call(rmHead, "reverse_movement", second, "Wrong lot");
    expect(await state()).toEqual({ consumed_kg: "0.000", released_kg: "200.000", open_kg: "0.000" });
    expect(await kgAt(s.location)).toBe("500.000");
  });

  test("many issues on the same item at once stay consistent and never deadlock", async () => {
    const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "1000" });
    const wos = await Promise.all(Array.from({ length: 15 }, () => makeWorkOrder(prodHead)));
    const r = await Promise.allSettled(wos.flatMap((w) => [issue(w, s.location, "50"), issue(w, s.location, "50")]));
    const failed = r.filter((x): x is PromiseRejectedResult => x.status === "rejected");
    expect(r.length - failed.length).toBe(20);
    expect(new Set(failed.map((f) => f.reason.code))).toEqual(new Set(["RC001"]));
    expect(await kgAt(s.location)).toBe("0.000");
  });
});

describe("transfers", () => {
  test("receiving more than was sent is refused, and a line cannot be received twice", async () => {
    const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "100" });
    const t = await call(incharge, "send_transfer", A.id, B.id, null, [{ location_id: s.location, dest_sub_location_id: B.bays[0], kg: "100" }], "Shift");
    const line = (await one("SELECT id FROM transfer_lines WHERE transfer_id = $1", t)).id;
    await refused(call(incharge, "receive_transfer", t, [{ line_id: line, kg: "101" }]), "RC008", /more than the 100\.000 kg sent/);
    const twice = await Promise.allSettled([1, 2].map(() => call(incharge, "receive_transfer", t, [{ line_id: line, kg: "100" }])));
    expect(twice.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await kgAt(await locationOf(s.lot, B.bays[0]!))).toBe("100.000");
  });

  test("one bad line cancels the whole challan and gives its number back", async () => {
    const s = await stock({ by: rmHead, bay: A.bays[0]!, kg: "100" });
    const s2 = await stock({ by: rmHead, bay: A.bays[0]!, kg: "10" });
    const last = async () => (await one("SELECT last_number FROM doc_counters WHERE series = 'challan'")).last_number;
    const before = await last();
    await refused(call(incharge, "send_transfer", A.id, B.id, null, [
      { location_id: s.location, dest_sub_location_id: B.bays[0], kg: "50" },
      { location_id: s2.location, dest_sub_location_id: B.bays[0], kg: "50" },
    ], "Shift"), "RC001");
    expect(await kgAt(s.location)).toBe("100.000");
    expect(await last()).toBe(before);
  });
});

describe("audit rounds", () => {
  test("cannot be cleared until every item is counted and every mismatch corrected and approved", async () => {
    const g = await makeGodown(1);
    const item = await makeItem("FG");
    const s = await stock({ by: rmHead, bay: g.bays[0]!, kg: "1000", item });
    await refused(call(qcHead, "create_audit_round", "15", techHead), "RC007", /needs Management/);
    await refused(call(mgmt, "create_audit_round", "50", techHead), "RC008");
    await refused(call(mgmt, "create_audit_round", "15", rmHead), "RC007", /custodian/);

    let round = "", target: any, counter = techHead;
    for (let i = 0; i < 200 && !target; i++) {
      counter = i % 2 ? qcHead : techHead;
      round = await call(mgmt, "create_audit_round", "15", counter);
      target = (await app.query("SELECT id FROM audit_items WHERE round_id = $1 AND item_id = $2", [round, item])).rows[0];
    }
    await refused(call(mgmt, "create_audit_round", "15", counter), "RC008", /assign a different head/);
    await refused(call(incharge, "record_count", target.id, null, null, "1000"), "RC007");

    const { rows: others } = await app.query("SELECT id, book_kg FROM audit_items WHERE round_id = $1 AND id <> $2", [round, target.id]);
    for (const o of others) await call(counter, "record_count", o.id, null, null, o.book_kg);
    await refused(call(mgmt, "clear_audit_round", round), "RC005", /1 not counted/);

    // 100 kg is issued after the snapshot; only the real 20 kg shortage is a gap
    await call(incharge, "issue_material", await makeWorkOrder(prodHead), s.location, "100", null, null, "Issue");
    await call(counter, "record_count", target.id, null, null, "880");
    expect(await one("SELECT book_kg, moved_kg, gap_kg, is_mismatch FROM audit_items WHERE id = $1", target.id))
      .toEqual({ book_kg: "1000.000", moved_kg: "-100.000", gap_kg: "-20.000", is_mismatch: true });
    await refused(call(mgmt, "clear_audit_round", round), "RC005", /1 with an open mismatch/);

    const c = await call(incharge, "raise_correction", s.lot, g.bays[0], "880", null, null, "Spillage found", target.id);
    await refused(call(mgmt, "clear_audit_round", round), "RC005");
    expect(await call(rmHead, "approve_correction", c)).toBe("head_approved");
    expect(await kgAt(s.location)).toBe("900.000");
    await refused(call(qcHead, "approve_correction", c), "RC007", /needs Management/);
    expect(await call(mgmt, "approve_correction", c)).toBe("posted");
    expect(await kgAt(s.location)).toBe("880.000");
    await call(mgmt, "clear_audit_round", round);
    const { movement_id } = await one("SELECT movement_id FROM corrections WHERE id = $1", c);
    await refused(call(rmHead, "reverse_movement", movement_id, "x"), "RC008", /cleared audit round/);
  });
});

describe("masters", () => {
  test("a head can add a godown and its bays; an incharge cannot", async () => {
    const add = (c: any, code: string) => c.query("INSERT INTO godowns (godown_code, godown_name) VALUES ($1, $1) RETURNING id", [code]);
    const id = await as(rmHead, async (c) => {
      const g = (await add(c, `NEW-${rmHead}`)).rows[0].id;
      await c.query("INSERT INTO sub_locations (sub_location_code, godown_id, name) VALUES ('R1', $1, 'Rack 1'), ('R2', $1, 'Rack 2')", [g]);
      return g;
    });
    expect((await app.query("SELECT 1 FROM sub_locations WHERE godown_id = $1", [id])).rowCount).toBe(2);
    await refused(as(incharge, (c) => add(c, "NOPE")), "RC007");
    await refused(as(rmHead, (c) => c.query("UPDATE positions SET is_head = true")), "RC007", /needs Management/);
  });

  test("a bay or godown holding stock cannot be switched off", async () => {
    const g = await makeGodown();
    await stock({ by: rmHead, bay: g.bays[0]!, kg: "5" });
    await refused(as(rmHead, (c) => c.query("UPDATE sub_locations SET is_active = false WHERE id = $1", [g.bays[0]])), "RC008", /still holds stock/);
    await refused(as(rmHead, (c) => c.query("UPDATE godowns SET is_active = false WHERE id = $1", [g.id])), "RC008", /still holds stock/);
    await as(rmHead, (c) => c.query("UPDATE sub_locations SET is_active = false WHERE id = $1", [g.bays[1]]));
  });

  test("tags: heads only, right pool only", async () => {
    const w = await stock({ by: rmHead, bay: A.bays[0]!, kg: "5", pool: "WASHING" });
    await refused(call(incharge, "add_lot_tag", w.lot, "washing_category", "BLACK"), "RC007");
    await refused(call(qcHead, "add_lot_tag", w.lot, "product", "X"), "RC008");
    await call(qcHead, "add_lot_tag", w.lot, "washing_category", "BLACK");
    expect((await one("SELECT tag_value FROM lot_tags WHERE lot_id = $1", w.lot)).tag_value).toBe("BLACK");
  });
});

test("non-moving flag: set after 8 idle months, not reset by a bay change, cleared by an issue", async () => {
  const old = await stock({ by: rmHead, bay: A.bays[0]!, kg: "100", originDate: "2025-01-01" });
  const fresh = await stock({ by: rmHead, bay: A.bays[0]!, kg: "100" });
  const flag = async (lot: string) => {
    await app.query("SELECT flag_non_moving()");
    return (await one("SELECT non_moving_flag AS f FROM stock_lots WHERE id = $1", lot)).f;
  };
  await call(incharge, "post_movement", old.location, "RM", "50", null, null, "Tidying", "relocation", null, A.bays[1]);
  expect([await flag(old.lot), await flag(fresh.lot)]).toEqual([true, false]);
  await call(incharge, "issue_material", await makeWorkOrder(prodHead), old.location, "10", null, null, "Issue");
  expect(await flag(old.lot)).toBe(false);
});
