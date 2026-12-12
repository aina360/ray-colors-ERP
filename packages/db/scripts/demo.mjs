// Rebuilds the local development database from nothing, with made-up sample data.
// Rows can never be deleted, so starting over means a new database. For that reason this
// only ever runs against the project's own local server.
import pg from "pg";
import { hashPassword } from "../../../apps/api/src/password.ts";
import { required } from "./env.mjs";
import { migrate } from "./migrate.mjs";
import { seed } from "./seed.mjs";

const url = new URL(required("DATABASE_URL_OWNER"));
if (url.hostname !== "127.0.0.1" || url.port !== "5433" || url.pathname !== "/raycolors") {
  console.error("Refused: sample data goes only into raycolors on 127.0.0.1:5433.");
  process.exit(1);
}

const adminUrl = new URL(url);
adminUrl.pathname = "/postgres";
const admin = new pg.Client({ connectionString: adminUrl.toString() });
await admin.connect();
// A running app holds connections that rc_owner may not close; the app lets go of them after
// 10 idle seconds, so wait for that.
for (let tries = 1; ; tries++) {
  try {
    await admin.query("DROP DATABASE IF EXISTS raycolors");
    break;
  } catch (e) {
    if (e.code !== "55006" || tries === 30) throw e;
    if (tries === 1) console.log("Waiting for the running app to let go of the database...");
    await new Promise((r) => setTimeout(r, 1000));
  }
}
await admin.query("CREATE DATABASE raycolors");
await admin.end();
migrate(url.toString());
await seed(url.toString());

const db = new pg.Client({ connectionString: url.toString() });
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
]) {
  users[code] = await insert("INSERT INTO app_users (name, position_id) SELECT $1, id FROM positions WHERE position_code = $2", name, code);
}
// Everyone gets the same trial password, so it is easy to try each position.
const hash = await hashPassword(required("DEMO_PASSWORD"));
for (const [code, id] of Object.entries(users)) {
  await db.query("SELECT give_sign_in($1, $2, $3)", [id, code.toLowerCase().replace("_", "."), hash]);
}
await db.query("UPDATE sign_in_accounts SET is_temporary = false");

async function as(code, fn) {
  await db.query("BEGIN");
  await db.query("SELECT set_config('app.user_id', $1, true)", [users[code]]);
  const r = await fn();
  await db.query("COMMIT");
  return r;
}

// --- places
const bays = {};
const godowns = {};
for (const n of [1, 2, 3]) {
  godowns[n] = await insert("INSERT INTO godowns (godown_code, godown_name) VALUES ($1, $2)", `G${n}`, `Demo Godown ${n}`);
  for (const b of ["A", "B", "C"]) {
    bays[`${n}${b}`] = await insert("INSERT INTO sub_locations (sub_location_code, godown_id, name) VALUES ($1, $2, $3)", b, godowns[n], `Bay ${b}`);
  }
}

// --- items
const items = {};
for (const [code, name, type, pack] of [
  ["RM-TIO2", "Titanium Dioxide", "RM", 25], ["RM-CBLK", "Carbon Black", "RM", 20], ["RM-PBLU", "Phthalo Blue", "RM", 25],
  ["RM-LDPE", "LDPE Carrier Resin", "RM", 25], ["RM-CACO", "Calcium Carbonate", "RM", 50], ["CH-LDPE", "LDPE Chips", "CHIP", 25],
  ["FG-WHT", "White Masterbatch W-70", "FG", 25], ["FG-BLK", "Black Masterbatch B-40", "FG", 25], ["FG-BLU", "Blue Masterbatch BL-12", "FG", 25],
  ["FG-UV", "UV Additive Masterbatch", "FG", 20],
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
await as("FG_HEAD", async () => {
  const at = await val("SELECT s.location_id FROM stock_position s JOIN stock_lots l ON l.id = s.lot_id WHERE l.source_work_order_id = $1 AND s.pool = 'FG'", blue);
  await db.query("SELECT post_movement($1, 'DISPATCH', 500, NULL, NULL, 'Customer order', 'dispatch', 'INV-DEMO-1')", [at]);
});
await as("OBR_INCHARGE", () => db.query("SELECT receive_customer_return('Demo Polymers', $1, 'D-113', 120, NULL, NULL, $2, 'Shade variation at party side', 'Use up to 10% in the next white batch')",
  [items["FG-WHT"], bays["3C"]]));
await as("RM_INCHARGE", () => db.query("SELECT post_movement($1, 'TRIAL', 20, NULL, NULL, 'Filler trial for a new grade', 'trial', 'RD-DEMO-01')", [loc["D-106/3A"]]));
await as("MANAGEMENT", () => db.query("SELECT create_audit_round(10, $1)", [users.QC_HEAD]));
await as("RM_HEAD", () => db.query("SELECT add_opening_lines($1)", [JSON.stringify([
  { item_code: "RM-CACO", pool: "RM", lot_no: "", godown_code: "G3", bay_code: "B", kg: "1500", cost: "18.2", origin_date: "2026-09-15", supplier_batch_no: "CC-0398" },
  { item_code: "FG-WHT", pool: "FG", lot_no: "00117", godown_code: "G3", bay_code: "A", kg: "775", cost: "201.4", origin_date: "2026-11-20", supplier_batch_no: "" },
])]));

const bad = await val("SELECT count(*)::int FROM stock_mismatches");
await db.end();
if (bad) throw new Error(`${bad} balances do not match their movements`);
console.log(`Sample data loaded (work orders ${white} and ${black}). Sign in as ${Object.keys(users).map((c) => c.toLowerCase().replace("_", ".")).join(", ")} with DEMO_PASSWORD from .env`);
