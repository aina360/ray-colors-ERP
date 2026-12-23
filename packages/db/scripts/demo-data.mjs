// Made-up sample people, stock and work orders for trying the ERP.
// Used by npm run db:demo on this computer, and by a demo server on its first start.
import pg from "pg";
import { hashPassword } from "../../../apps/api/src/password.ts";

/** Loads the sample data into a database that is migrated and seeded but has no people yet. */
export async function loadDemoData(url, demoPassword) {
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  const val = async (sql, ...p) => Object.values((await db.query(sql, p)).rows[0])[0];
  const insert = (sql, ...p) => val(`${sql} RETURNING id`, ...p);

  // --- people, one per position
  const users = {};
  for (const [code, name] of [
    ["RM_INCHARGE", "Demo RM Incharge"], ["WR_INCHARGE", "Demo Washing Incharge"], ["OBR_INCHARGE", "Demo Off Batch Incharge"],
    ["FG_INCHARGE", "Demo FG Incharge"], ["DISPATCH", "Demo Dispatch Incharge"], ["RM_HEAD", "Demo RM Head"],
    ["FG_HEAD", "Demo FG Head"], ["PROD_HEAD", "Demo Production Head"], ["QC_HEAD", "Demo QC Head"],
    ["TECH_HEAD", "Demo Technical Head"], ["MANAGEMENT", "Demo Management"],
    ["SALES_HEAD", "Demo Sales Head"], ["SALES", "Demo Sales"], ["ACCOUNTS", "Demo Accounts"], ["KD_OFFICE", "Demo KD Office"], ["SECURITY", "Demo Security"],
    ["LAB_INCHARGE", "Demo Lab Incharge"], ["LAB_OPERATOR", "Demo Lab Operator"], ["PRODUCTION", "Demo Production"], ["PURCHASE", "Demo Purchase"], ["HR", "Demo HR"],
  ]) {
    users[code] = await insert("INSERT INTO app_users (name, position_id) SELECT $1, id FROM positions WHERE position_code = $2", name, code);
  }
  // A username has at least three letters, so HR signs in as hr.office.
  const usernameOf = (code) => (code === "HR" ? "hr.office" : code.toLowerCase().replace("_", "."));
  // Everyone gets the same trial password, so it is easy to try each position.
  const hash = await hashPassword(demoPassword);
  for (const [code, id] of Object.entries(users)) {
    await db.query("SELECT give_sign_in($1, $2, $3)", [id, usernameOf(code), hash]);
  }
  await db.query("UPDATE sign_in_accounts SET is_temporary = false");

  async function as(code, fn) {
    await db.query("BEGIN");
    await db.query("SELECT set_config('app.user_id', $1, true)", [users[code]]);
    const r = await fn();
    await db.query("COMMIT");
    return r;
  }

  // --- job workers, for material sent out for a process (ITC-04 needs their GSTIN and state)
  await db.query(`INSERT INTO job_workers (name, gstin, state) VALUES
    ('Demo Pulverisers', '24AAAAA0000A1Z5', 'Gujarat'), ('Demo Compounders', '27BBBBB1111B1Z6', 'Maharashtra')`);

  // --- places
  const bays = {};
  const godowns = {};
  for (const n of [1, 2, 3]) {
    godowns[n] = await insert("INSERT INTO godowns (godown_code, godown_name, has_guard) VALUES ($1, $2, $3)", `G${n}`, `Unit ${n}`, n !== 3);
    for (const b of ["A", "B", "C"]) {
      bays[`${n}${b}`] = await insert("INSERT INTO sub_locations (sub_location_code, godown_id, name) VALUES ($1, $2, $3)", b, godowns[n], `Bay ${b}`);
    }
  }

  // --- items
  const items = {};
  for (const [code, name, type, pack] of [
    ["RM-TIO2", "Titanium Dioxide", "RM", 25], ["RM-CBLK", "Carbon Black", "RM", 20], ["RM-PBLU", "Phthalo Blue", "RM", 25],
    ["RM-LDPE", "LDPE Carrier Resin", "RM", 25], ["RM-CACO", "Calcium Carbonate", "RM", 50], ["RM-PGRN", "Phthalo Green", "RM", 25], ["CH-LDPE", "LDPE Chips", "CHIP", 25],
    ["FG-WHT", "White Masterbatch W-70", "FG", 25], ["FG-BLK", "Black Masterbatch B-40", "FG", 25], ["FG-BLU", "Blue Masterbatch BL-12", "FG", 25],
    ["FG-UV", "UV Additive Masterbatch", "FG", 20], ["FG-GRN", "Green Masterbatch G-20", "FG", 25],
  ]) {
    items[code] = await insert("INSERT INTO items (item_code, item_name, item_type, standard_pack_kg) VALUES ($1, $2, $3, $4)", code, name, type, pack);
  }

  // Minimum levels, as on the RM Stock and Finished Goods sheets. Phthalo Blue starts below its minimum.
  for (const [code, min, reorder] of [["RM-PBLU", 500, 1000], ["RM-TIO2", 2000, 5000], ["RM-CBLK", 1000, 2500], ["FG-WHT", 1000, 2000]]) {
    await db.query("UPDATE items SET min_level_kg = $2, reorder_kg = $3 WHERE item_code = $1", [code, min, reorder]);
  }
  // Washing is sorted by colour at Ray Colors. These sit beside the four from the build guide.
  for (const [code, name] of [["WHITE", "White wash"], ["YELLOW", "Yellow wash"], ["BROWN", "Brown wash"], ["VIOLET", "Violet wash"], ["BLUE", "Blue wash"]]) {
    await db.query("INSERT INTO washing_categories (category_code, name) VALUES ($1, $2) ON CONFLICT DO NOTHING", [code, name]);
  }

  // --- opening stock: lot no, pool, item, cost, age in days, [bay, kg]...
  const loc = {};
  const lots = {};
  await as("MANAGEMENT", async () => {
    for (const [no, pool, item, cost, age, ...spots] of [
      ["D-101", "RM", "RM-TIO2", 245.5, 40, ["1A", 2500], ["2A", 1200]],
      ["D-102", "RM", "RM-TIO2", 251, 12, ["1A", 1000]],
      ["D-103", "RM", "RM-CBLK", 118.75, 65, ["1B", 1860]],
      ["D-104", "RM", "RM-PBLU", 612.4, 300, ["1B", 240]],
      ["D-105", "RM", "RM-LDPE", 96.2, 20, ["2A", 8000], ["2B", 4500]],
      ["D-106", "RM", "RM-CACO", 18.5, 90, ["3A", 6000]],
      ["D-107", "QUARANTINE", "RM-CBLK", 121, 2, ["1C", 1500]],
      ["D-108", "CHIPS", "CH-LDPE", 104, 15, ["2B", 900]],
      ["D-109", "WASHING", "FG-BLK", 60, 120, ["3B", 310]],
      ["D-110", "REUSABLE", "FG-WHT", 140, 35, ["3B", 185.5]],
      ["D-111", "OFF_BATCH", "FG-BLU", 180, 270, ["3C", 420]],
      ["D-112", "REJECTION", "FG-UV", 210, 50, ["3C", 200]],
      ["D-113", "FG", "FG-WHT", 198.3, 8, ["3A", 1026]],
      ["D-114", "FG", "FG-BLK", 142.1, 5, ["3A", 2250]],
      ["D-115", "SCRAP", "FG-BLK", 12, 100, ["3C", 760]],
    ]) {
      lots[no] = await val("SELECT _create_lot($1, $2, 'opening', $3, current_date - $4::int, $5, NULL, $6)",
        pool, items[item], cost, age, pool === "RM" || pool === "QUARANTINE" ? `SB-${no.slice(2)}` : null, no);
      for (const [bay, kg] of spots) {
        await db.query("SELECT _move_in(_actor(), $1, 'OPENING', $2, $3, NULL, NULL, 'Sample opening stock', 'opening', 'DEMO')", [lots[no], bays[bay], kg]);
        loc[`${no}/${bay}`] = await val("SELECT id FROM stock_locations WHERE lot_id = $1 AND sub_location_id = $2", lots[no], bays[bay]);
      }
    }
    await db.query("SELECT flag_non_moving()");
  });
  await as("QC_HEAD", () => db.query("SELECT add_lot_tag($1, 'washing_category', 'BLACK')", [lots["D-109"]]));

  // --- a little activity, so every screen has something on it
  const [white, black] = await as("PROD_HEAD", async () => {
    const a = await val("SELECT create_work_order($1, 2000, current_date + 7, 0, $2, $3, $4)", items["FG-WHT"],
      "Disperse titanium fully before adding the carrier", "25 kg HDPE bags, lot number on every bag", "For Demo Polymers");
    const b = await val("SELECT create_work_order($1, 1500, current_date + 12, 200, $2, $3, NULL)", items["FG-BLK"],
      "Rework 200 kg of off-shade black into this lot", "25 kg bags");
    await db.query("SELECT reserve($1, $2, 1400)", [a, items["RM-TIO2"]]);
    await db.query("SELECT reserve($1, $2, 600)", [a, items["RM-LDPE"]]);
    await db.query("SELECT reserve($1, $2, 1700)", [b, items["RM-CBLK"]]);
    return [a, b];
  });
  await as("RM_INCHARGE", async () => {
    await db.query("SELECT issue_material($1, $2, 500, NULL, NULL, 'First charge', NULL)", [white, loc["D-101/1A"]]);
    await db.query("SELECT send_transfer($1, $2, 'GJ-23-DEMO', $3, 'Balancing stock')",
      [godowns[2], godowns[1], JSON.stringify([{ location_id: loc["D-105/2A"], dest_sub_location_id: bays["1C"], kg: 1000 }])]);
    await db.query("SELECT raise_correction($1, $2, 1880, NULL, NULL, 'Counted one more bag behind the rack', NULL)", [lots["D-103"], bays["1B"]]);
  });

  // --- goods inward, part released by QC, and one lot carried through to finished goods
  const bayId = (b) => bays[b];
  const [grnBlue, grnWhite] = await as("RM_INCHARGE", async () => {
    const receive = (supplier, po, age, lines) => val("SELECT receive_goods($1, $2, current_date - $3::int, $4)", supplier, po, age, JSON.stringify(lines));
    return [
      await receive("Demo Pigments Ltd", "PO-DEMO-1", 6, [{ item_id: items["RM-PBLU"], kg: "1000", supplier_batch_no: "PB-7781", sub_location_id: bayId("1C"), rate: "598.4000" }]),
      await receive("Demo Minerals Co", "PO-DEMO-2", 1, [
        { item_id: items["RM-TIO2"], kg: "5000", supplier_batch_no: "TD-2210", sub_location_id: bayId("1C"), rate: "249.7500" },
        { item_id: items["RM-CACO"], kg: "2000", supplier_batch_no: "CC-0415", sub_location_id: bayId("3A"), rate: "18.9000" },
      ]),
    ];
  });
  const spotOf = (grn, item, pool) => val(`SELECT s.location_id FROM stock_position s JOIN stock_lots q ON q.lot_no = s.lot_no JOIN goods_inward_lines g ON g.lot_id = q.id
    WHERE g.goods_inward_id = $1 AND s.item_id = $2 AND s.pool = $3`, grn, items[item], pool);
  await as("QC_HEAD", async () => {
    const decide = async (grn, item, decision, kg, note) =>
      db.query("SELECT qc_decide($1, $2, $3, NULL, NULL, $4, NULL)", [await spotOf(grn, item, "QUARANTINE"), decision, kg, note]);
    await decide(grnBlue, "RM-PBLU", "clear", 1000, "Shade and strength within limits");
    await decide(grnWhite, "RM-TIO2", "clear", 4000, "Passed");
    await decide(grnWhite, "RM-TIO2", "reject", 400, "Bags wet on arrival");
    await decide(grnWhite, "RM-TIO2", "hold", null, "Moisture retest tomorrow");
  });
  const blue = await as("PROD_HEAD", () => val("SELECT create_work_order($1, 900, current_date + 2, 0, $2, $3, $4)", items["FG-BLU"],
    "Match shade to standard BL-12", "Pallets of 40 bags", "Urgent"));
  await as("RM_INCHARGE", async () => {
    const issue = await val("SELECT issue_material($1, $2, 300, NULL, NULL, 'Full charge', NULL)", blue, await spotOf(grnBlue, "RM-PBLU", "RM"));
    await db.query("SELECT issue_material($1, $2, 650, NULL, NULL, 'Full charge', NULL)", [blue, loc["D-105/2B"]]);
    await db.query("SELECT return_material($1, 50, NULL, NULL, $2, 'Two bags not opened')", [issue, bayId("1B")]);
  });
  // What came out of the blue lot: finished goods, and washing and scrap given back.
  const out = (pool, kg, bay) => ({ pool, kg, sub_location_id: bayId(bay) });
  await as("FG_INCHARGE", () => db.query("SELECT record_work_order_output($1, $2, 'Day shift')", [blue, JSON.stringify([out("FG", "880", "3A")])]));
  await as("PROD_HEAD", async () => {
    await db.query("SELECT record_work_order_output($1, $2, 'End of run')", [blue, JSON.stringify([out("WASHING", "10", "3B"), out("SCRAP", "5", "3C")])]);
    await db.query("SELECT adjust_work_order($1, 20, 'Customer accepts 880 kg')", [blue]);
  });
  // --- Sales: parties, orders, and one dispatch at each stage (gone, waiting for the invoice, to load)
  const party = {};
  for (const [name, gstin, state, city] of [
    ["Demo Polymers", "24CCCCC2222C1Z7", "Gujarat", "Ahmedabad"], ["Demo Films", "24DDDDD3333D1Z8", "Gujarat", "Vapi"],
    ["Demo Pipes", "27EEEEE4444E1Z9", "Maharashtra", "Pune"],
  ]) party[name] = await insert("INSERT INTO parties (name, gstin, state, city) VALUES ($1, $2, $3, $4)", name, gstin, state, city);
  await as("SALES", () => db.query("SELECT save_crm_associate(NULL, $1)", [JSON.stringify({ name: "Demo Agent", country: "Nepal", currency: "USD" })]));
  const fgAt = (lotNo) => val("SELECT s.location_id FROM stock_position s WHERE s.lot_no = $1 AND s.pool = 'FG' ORDER BY s.location_id LIMIT 1", lotNo);
  const blueLot = await val("SELECT lot_no FROM work_orders WHERE id = $1", blue);
  const [soBlue, soWhite, soBlack] = await as("SALES", async () => {
    const order = (p, item, kg, by, po, terms) => val("SELECT create_sales_order($1, $2, $3, $4, current_date - 6, 'VRL Logistics', $5, current_date + $6::int, NULL)",
      party[p], items[item], kg, po, terms, by);
    return [
      await order("Demo Polymers", "FG-BLU", 800, 3, "DP/PO/118", "To pay"),
      await order("Demo Films", "FG-WHT", 1000, 5, "DF-2291", "Paid"),
      await order("Demo Pipes", "FG-BLK", 500, -2, "PP-77", "Ex-works"),
    ];
  });
  const plan = (so, kg, day) => as("SALES", () => val("SELECT plan_dispatch($1, $2, $3, current_date + $4::int, NULL, NULL)", so, godowns[3], kg, day));
  const load = (d, lotNo, kg, vehicle) => as("DISPATCH", async () =>
    db.query("SELECT load_dispatch($1, $2, $3, 'Demo Driver', NULL, NULL)", [d, JSON.stringify([{ location_id: await fgAt(lotNo), kg }]), vehicle]));
  const gone = await plan(soBlue, 500, 0);
  await load(gone, blueLot, 500, "GJ-01-DM-1001");
  await as("ACCOUNTS", () => db.query("SELECT invoice_dispatch($1, 'INV-DEMO-1', current_date, NULL)", [gone]));
  await as("SECURITY", () => db.query("SELECT let_out_dispatch($1, 'GJ-01-DM-1001', 'Seal 4471')", [gone]));
  const loaded = await plan(soBlack, 100, 0);
  await load(loaded, "D-114", 100, "MH-12-DM-2002");
  await plan(soWhite, 150, 0);
  await as("OBR_INCHARGE", () => db.query("SELECT receive_customer_return('Demo Polymers', $1, 'D-113', 120, NULL, NULL, $2, 'Shade variation at party side', 'Use up to 10% in the next white batch')",
    [items["FG-WHT"], bays["3C"]]));
  await as("RM_INCHARGE", () => db.query("SELECT post_movement($1, 'TRIAL', 20, NULL, NULL, 'Filler trial for a new grade', 'trial', 'RD-DEMO-01')", [loc["D-106/3A"]]));
  await as("MANAGEMENT", () => db.query("SELECT create_audit_round(10, $1)", [users.QC_HEAD]));
  await as("RM_HEAD", () => db.query("SELECT add_opening_lines($1)", [JSON.stringify([
    { item_code: "RM-CACO", pool: "RM", lot_no: "", godown_code: "G3", bay_code: "B", kg: "1500", cost: "18.2", origin_date: "2026-09-15", supplier_batch_no: "CC-0398" },
    { item_code: "FG-WHT", pool: "FG", lot_no: "00117", godown_code: "G3", bay_code: "A", kg: "775", cost: "201.4", origin_date: "2026-11-20", supplier_batch_no: "" },
  ])]));

  // --- Lab: the tests, and one request at each stage. Only the green items have QC parameters.
  const op = [users.LAB_OPERATOR];
  const test = {};
  await as("LAB_INCHARGE", async () => {
    for (const [key, name, kind, unit, method, minutes, clean] of [
      ["MFI", "Melt flow index", "number", "g/10 min", "ASTM D1238", 15, 10], ["FPV", "Filter pressure value", "number", "bar/g", "EN 13900-5", 15, 20],
      ["ASH", "Ash content", "number", "%", "ISO 3451-1", 35, 0], ["MOI", "Moisture", "number", "%", null, 20, 5],
      ["STR", "Colour strength", "number", "%", "Against the standard", 30, 10], ["SHADE", "Shade on film", "judged", null, "Against the standard", 10, 15],
      ["DISP", "Dispersion", "judged", null, "Film under light", 10, 15],
    ]) test[key] = await val("SELECT save_lab_test(NULL, $1, $2, $3, $4, $5, $6, $7, true)", name, kind, unit, method, minutes, clean, op);
    const spec = (item, t, type, a, b, condition, dosage) =>
      db.query("SELECT save_lab_spec($1, $2, $3, $4, $5, NULL, $6, $7, true)", [items[item], test[t], type, a, b, condition ?? null, dosage ?? null]);
    await spec("FG-GRN", "MFI", "target", 12, 3, "190 °C / 2.16 kg");
    await spec("FG-GRN", "STR", "target", 100, 3, null, "2% in LDPE");
    await spec("FG-GRN", "SHADE", "judged", null, null, null, "2% in LDPE");
    await spec("FG-GRN", "FPV", "max", 1.2, null);
    await spec("RM-PGRN", "MOI", "max", 0.5, null);
    await spec("RM-PGRN", "STR", "range", 97, 103, null, "0.5% in LDPE");
  });
  const testsOf = async (request) => (await db.query("SELECT id, test_id FROM lab_request_tests WHERE request_id = $1 ORDER BY id", [request])).rows;
  /** Gives every test out, runs it, and locks the report. readings: by test, a number or true/false. */
  const report = async (request, readings) => {
    const rows = await testsOf(request);
    const of = (t) => readings[Object.keys(test).find((k) => test[k] === t.test_id)];
    const value = (v) => (typeof v === "boolean" ? [null, v] : [v, null]);
    await as("LAB_INCHARGE", async () => { for (const t of rows) await db.query("SELECT allocate_lab_test($1, $2)", [t.id, users.LAB_OPERATOR]); });
    await as("LAB_OPERATOR", async () => { for (const t of rows) await db.query("SELECT finish_lab_test($1, $2, $3, NULL)", [t.id, ...value(of(t))]); });
    await as("LAB_INCHARGE", async () => {
      for (const t of rows) await db.query("SELECT set_lab_reading($1, $2, $3)", [t.id, ...value(of(t))]);
      await db.query("SELECT lock_lab_report($1, 'Rack 1')", [request]);
    });
  };
  const ask = (who, kind, stage, o = {}) => as(who, () => val("SELECT raise_lab_request($1, $2, $3, NULL, $4, $5, $6, $7, $8, $9)",
    kind, stage, o.order ?? null, o.item ?? null, o.batch ?? null, o.kg ?? null, o.supplier ?? null, o.reference ?? null, o.remarks ?? null));
  const [green, greenNext] = await as("PROD_HEAD", async () => [
    await val("SELECT create_work_order($1, 600, current_date + 9, 0, NULL, '25 kg bags', NULL)", items["FG-GRN"]),
    await val("SELECT create_work_order($1, 900, current_date + 14, 0, NULL, '25 kg bags', NULL)", items["FG-GRN"]),
  ]);
  await report(await ask("PRODUCTION", "production", "initial", { order: green, batch: 1, kg: 10 }), { MFI: 12.4, STR: 99.1, SHADE: true, FPV: 0.8 });
  await report(await ask("PRODUCTION", "production", "final", { order: green, batch: 1, kg: 300 }), { MFI: 12.9, STR: 100.6, SHADE: true, FPV: 0.75 });
  await report(await ask("PRODUCTION", "production", "final", { order: green, batch: 2, kg: 300 }), { MFI: 13.2, STR: 94.5, SHADE: true, FPV: 0.9 });
  await ask("PRODUCTION", "production", "initial", { order: greenNext, batch: 1, kg: 10, remarks: "First charge of the new lot" });
  const sample = await ask("PURCHASE", "purchase", "pre_shipment", { item: items["RM-PGRN"], supplier: "Demo Pigments Ltd", reference: "PO-DEMO-3, batch PG-118" });
  await as("LAB_INCHARGE", async () => { for (const t of await testsOf(sample)) await db.query("SELECT allocate_lab_test($1, $2)", [t.id, users.LAB_OPERATOR]); });

  // --- salaries: made-up people. Last month's SF salary is approved and unpaid, the VS one waits for approval.
  const rc = await val("SELECT id FROM pay_companies WHERE code = 'RC'");
  const lastMonth = await val("SELECT to_char(date_trunc('month', current_date) - interval '1 month', 'YYYY-MM-DD')");
  const thisMonth = await val("SELECT to_char(date_trunc('month', current_date), 'YYYY-MM-DD')");
  const hire = (code, name, kind, department, designation, rate, basic, esi) => as("HR", () => val(
    "SELECT save_pay_employee(NULL, $1, $2, $3, $4, $5, $6, DATE '2024-04-01', NULL, $7, $8, true, $9, NULL, NULL, $10, 'ICIC0000001', NULL)",
    code, rc, name, kind, department, designation, rate, basic, esi, `0000${code.slice(-3)}12345`));
  const sf = [
    await hire("RC101", "Demo Asha Patel", "SF", "Accounts", "Executive", 21500, 14208, true),
    await hire("RC102", "Demo Bharat Shah", "SF", "Production", "Supervisor", 32000, 18000, false),
    await hire("RC103", "Demo Chirag Rana", "SF", "Store", "Assistant", 18000, null, true),
    await hire("RC104", "Demo Deepa Joshi", "SF", "Lab", "Chemist", 26000, 15000, false),
  ];
  const vs = [
    await hire("RC201", "Demo Ganesh Vasava", "VS", "Production", "Helper", 546, null, true),
    await hire("RC202", "Demo Hitesh Parmar", "VS", "Washing", "Worker", 520, null, true),
  ];
  const attend = (kind, rows) => as("HR", () => val("SELECT save_pay_attendance($1, $2, $3, $4, NULL)", rc, lastMonth, kind, JSON.stringify(rows)));
  const sfRun = await attend("SF", [
    { employee_id: sf[0], present: 26 },
    { employee_id: sf[1], present: 24, paid_leave: 2, tds: 900 },
    { employee_id: sf[2], present: 22, unpaid_leave: 2, absent: 1, short_leaves: 3 },
    { employee_id: sf[3], present: 25, paid_leave: 1, adjustment: 750, remark: "Sunday stock count" },
  ]);
  const vsRun = await attend("VS", [{ employee_id: vs[0], hours: 212 }, { employee_id: vs[1], hours: 196, loan_emi: 500 }]);
  for (const run of [sfRun, vsRun]) await as("HR", () => db.query("SELECT submit_pay_run($1)", [run]));
  await as("MANAGEMENT", () => db.query("SELECT approve_pay_run($1)", [sfRun]));
  await as("HR", () => db.query("SELECT save_pay_advance($1, $2, 1, 500)", [sf[2], thisMonth]));

  const bad = await val("SELECT count(*)::int FROM stock_mismatches");
  await db.end();
  if (bad) throw new Error(`${bad} balances do not match their movements`);
  return `Sample data loaded (work orders ${white} and ${black}). Sign in as ${Object.keys(users).map(usernameOf).join(", ")}`;
}
