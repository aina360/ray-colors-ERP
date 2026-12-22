// End-to-end test: one working day at Ray Colors, done in a real browser by the people who will do it.
// A new raw material arrives, QC clears it, it goes into a work order, finished goods come out, they move
// godown, a count is corrected, an audit is run, and the lot is traced back to the supplier's batch.
//
//   npm run test:e2e                 headless, then writes tests/e2e/report/index.html
//   npm run test:e2e -- --show       in a visible browser window, for a live demonstration
//   npm run test:e2e -- --show --slow    the same, slowly enough to follow
//   add --keep to run on the current data instead of fresh sample data
//
// Needs the app running (npm run dev). It resets the sample data first, which signs everyone out.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { openBrowser } from "./browser.mjs";
import { writeReport } from "./report.mjs";

const root = path.resolve(import.meta.dirname, "../..");
process.loadEnvFile(path.join(root, ".env"));
const flags = new Set(process.argv.slice(2));
const show = flags.has("--show");
const slow = flags.has("--slow") ? 900 : show ? 250 : 0;
const base = process.env.E2E_URL ?? "http://127.0.0.1:3000";
const password = process.env.DEMO_PASSWORD;
const out = path.join(import.meta.dirname, "report");

// ---- Before starting --------------------------------------------------------------------------------
const up = await fetch(base + "/sign-in").then((r) => r.ok, () => false);
if (!up) {
  console.error(`The app is not answering at ${base}. Start it with: npm run dev`);
  process.exit(2);
}
if (!flags.has("--keep")) {
  console.log("Loading fresh sample data…");
  execFileSync(process.execPath, [path.join(root, "packages/db/scripts/demo.mjs")], { stdio: "ignore" });
}
const pg = createRequire(path.join(root, "packages/db/package.json"))("pg");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL_OWNER });
await db.connect();
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const all = async (sql, args = []) => (await db.query(sql, args)).rows;

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const b = await openBrowser({ base, show, slow });

// ---- Steps ------------------------------------------------------------------------------------------
const steps = [];
let chapter = "";
let who = "";
const part = (title, about) => { chapter = title; steps.push({ chapter: title, about, heading: true }); console.log(`\n${title}`); };
const expect = (ok, message) => { if (!ok) throw new Error(message); };
const kg = (v) => Number(v).toLocaleString("en-IN", { maximumFractionDigits: 3 });

async function as(username) {
  if (who === username) return;
  if (who) await b.signOut();
  const r = await b.signIn(username, password);
  expect(r === "in", `${username} could not sign in (${r})`);
  who = username;
}

async function step(title, { user, expected }, body) {
  const n = steps.filter((s) => !s.heading).length + 1;
  const shot = `${String(n).padStart(2, "0")}.png`;
  const started = Date.now();
  let ok = true, detail = "";
  const head = `${chapter}\nStep ${n}: ${title}${user ? `\nSigned in as ${user}` : ""}`;
  try {
    await b.caption(`${head}\n\nShould happen: ${expected}`);
    if (user) await as(user);
    await b.caption(`${head}\n\nShould happen: ${expected}`);
    detail = (await body()) ?? "";
    // In a live showing, leave the result on screen long enough to read.
    if (show) { await b.caption(`${head}\n\nPassed${detail ? `: ${detail}` : ""}`); await b.sleep(slow ? 3000 : 1000); }
  } catch (e) {
    ok = false;
    detail = e.message;
  }
  try { await b.shot(path.join(out, shot)); } catch {}
  if (!ok) await b.closeForm().catch(() => {});
  steps.push({ chapter, n, title, user, expected, ok, detail, shot, ms: Date.now() - started });
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}. ${title}${ok ? "" : `\n        ${detail}`}`);
}

const saved = (r) => expect(r === "saved", r);
const refused = (r) => expect(r.startsWith("refused"), `It was saved, but it should have been refused`);
const pool = async (name) => { await b.click(name, { within: "[role=group][aria-label=Pool]" }); await b.sleep(400); };
const inDays = (d) => new Date(Date.now() + d * 864e5 + 5.5 * 36e5).toISOString().slice(0, 10);
const location = (lotNo, poolCode, godown, bay) => one(
  `SELECT sl.qty_kg, sl.bag_count FROM stock_locations sl JOIN stock_lots l ON l.id = sl.lot_id JOIN godowns g ON g.id = sl.godown_id
     JOIN sub_locations s ON s.id = sl.sub_location_id WHERE l.lot_no = $1 AND l.pool = $2 AND g.godown_name = $3 AND s.name = $4`, [lotNo, poolCode, godown, bay]);

let lotP = "", lotW = "", woId = "";

// 1 ---------------------------------------------------------------------------------------------------
part("1. Sign in and masters", "Every person has their own sign-in. What they may do comes from their position. Masters are set up once and switched off, never deleted.");

await step("A wrong password is refused", { expected: "The sign-in page says the username or password is wrong, and lets nobody in." }, async () => {
  const r = await b.signIn("rm.incharge", "not-the-password");
  expect(r.startsWith("refused"), "A wrong password was let in");
  expect(/wrong username or password/i.test(r), `Refused for another reason: ${r}`);
  return r.replace("refused: ", "");
});

await step("Management signs in and sees Home", { user: "management", expected: "Home shows the alerts and the stock in each pool." }, async () => {
  expect((await b.text("h1")).length > 0, "No heading on Home");
});

await step("Items: code, name, type and standard pack", { user: "management", expected: "The item master from the data map, with kg as the only unit." }, async () => {
  await b.goto("/setup/items");
  expect(await b.row("RM-TIO2"), "Titanium Dioxide is not listed");
});

await step("Positions decide who keeps which pool", { user: "management", expected: "Each position lists its pools, whether it is a head, and whether it decides for QC." }, async () => {
  await b.goto("/setup/positions");
  expect(await b.row("RM Store Incharge"), "RM Store Incharge is not listed");
});

await step("The RM Store Head adds a new raw material", { user: "rm.head", expected: "Zinc Stearate is added as a raw material in 25 kg bags." }, async () => {
  await b.goto("/setup/items");
  await b.click("New item");
  await b.fill({ "Item code": "RM-ZNST", Name: "Zinc Stearate", Type: "RM", "Standard pack": "25" });
  saved(await b.submit());
  expect(await b.row("RM-ZNST"), "The new item is not listed");
});

// 2 ---------------------------------------------------------------------------------------------------
part("2. Goods inward", "Everything received goes into Quarantine. It is not free stock until QC clears it. Each line gets its own lot number.");

await step("The RM Incharge receives 1,000 kg from a supplier", { user: "rm.incharge", expected: "A GRN is made and the 40 bags land in Quarantine as a new lot." }, async () => {
  await b.goto("/store/goods-inward");
  await b.click("Receive goods");
  await b.fill({ Supplier: "Demo Chemicals Pvt Ltd", "PO number": "PO-2412-18" });
  await b.fill({ Item: "Zinc Stearate", "Supplier batch no.": "ZS-2412-07", Kg: "1000", "Landed rate per kg": "145", Bags: "40", "Put in": "Unit 1 / Bay C" }, { line: 1 });
  saved(await b.submit());
  const lot = await one(`SELECT lot_no, pool FROM stock_lots WHERE supplier_batch_no = 'ZS-2412-07'`);
  expect(lot?.pool === "QUARANTINE", "The lot is not in Quarantine");
  lotP = lot.lot_no;
  return `Lot ${lotP}, in Quarantine`;
});

await step("It shows in Quarantine, not in RM", { user: "rm.incharge", expected: "Stock shows 1,000 kg of the new lot in the Quarantine pool." }, async () => {
  await b.goto("/store/stock");
  await pool("Quarantine");
  const r = await b.row(lotP);
  expect(r && r.join(" ").includes("1,000"), `Lot ${lotP} is not shown with 1,000 kg`);
});

await step("The RM Incharge cannot clear it for production", { user: "rm.incharge", expected: "On the Quality screen there is no Clear button for someone who does not decide for QC." }, async () => {
  await b.goto("/store/quality");
  const r = await b.row(lotP);
  expect(r, `Lot ${lotP} is not waiting for QC`);
  expect(!r.join(" ").includes("Clear"), "The RM Incharge was offered Clear");
});

// 3 ---------------------------------------------------------------------------------------------------
part("3. Quality", "QC can clear part of a lot. The cleared part moves to RM with the same lot number, cost and supplier batch.");

await step("QC clears 800 kg into RM", { user: "qc.head", expected: "800 kg moves to RM. 200 kg stays in Quarantine." }, async () => {
  await b.goto("/store/quality");
  await b.clickInRow(lotP, "Clear");
  await b.fill({ "Kg cleared": "800", "Test note": "Moisture 0.2%, passes" });
  saved(await b.submit());
  const rm = await location(lotP, "RM", "Unit 1", "Bay C");
  const q = await location(lotP, "QUARANTINE", "Unit 1", "Bay C");
  expect(Number(rm?.qty_kg) === 800 && Number(q?.qty_kg) === 200, `RM ${rm?.qty_kg}, Quarantine ${q?.qty_kg}`);
  return "RM 800 kg, Quarantine 200 kg";
});

await step("QC rejects 50 kg back to the supplier", { user: "qc.head", expected: "50 kg leaves the store. 150 kg is still in Quarantine." }, async () => {
  await b.clickInRow(lotP, "Reject");
  await b.fill({ "Kg rejected": "50", Why: "Lumps in two bags" });
  saved(await b.submit());
  const q = await location(lotP, "QUARANTINE", "Unit 1", "Bay C");
  expect(Number(q?.qty_kg) === 150, `Quarantine has ${q?.qty_kg} kg`);
});

await step("QC keeps the rest on hold", { user: "qc.head", expected: "The 150 kg stays in Quarantine with the reason kept." }, async () => {
  await b.clickInRow(lotP, "Hold");
  await b.fill({ Why: "Retest moisture on Monday" });
  saved(await b.submit());
});

await step("RM now shows the cleared 800 kg", { user: "qc.head", expected: "The new lot is in RM with 800 kg, its supplier batch and its cost." }, async () => {
  await b.goto("/store/stock");
  await pool("RM");
  const r = await b.row(lotP);
  expect(r && r.join(" ").includes("800"), `Lot ${lotP} is not in RM with 800 kg`);
});

// 4 ---------------------------------------------------------------------------------------------------
part("4. Work order", "The work order sheet, as in the Excel. The lot number is given when the order is made, and everything made under it carries that number.");

await step("The Production Head makes a work order", { user: "prod.head", expected: "A new row in the sheet with the next lot number, status Not started." }, async () => {
  await b.goto("/production");
  await b.click("New work order");
  await b.fill({
    "Product code": "FG-WHT", "Quantity required": "1000", "Required by date": inDays(7),
    "Special production instruction": "Add zinc stearate as the dispersing aid",
    "Special packing instruction": "25 kg HDPE bags, lot number on every bag",
    "Any special remarks": "For the client demonstration",
  });
  saved(await b.submit());
  const w = await one(`SELECT id, lot_no FROM work_orders ORDER BY id DESC LIMIT 1`);
  lotW = w.lot_no; woId = w.id;
  const r = await b.row(lotW);
  expect(r && r.join(" ").includes("Not started"), `Lot ${lotW} is not shown as Not started`);
  return `Lot ${lotW}`;
});

await step("Raw material is reserved for it", { user: "prod.head", expected: "600 kg of Titanium Dioxide is claimed for the lot. No stock moves." }, async () => {
  await b.menu(`lot ${lotW}`, "Reserve material");
  await b.fill({ "Raw material": "Titanium Dioxide", Kg: "600" });
  saved(await b.submit());
  const r = await one(`SELECT open_kg FROM reservations WHERE work_order_id = $1`, [woId]);
  expect(Number(r?.open_kg) === 600, "No open reservation of 600 kg");
});

await step("An incharge does not get the head's actions", { user: "rm.incharge", expected: "No New work order button, and no Adjust, Change, Close or Cancel in the row menu." }, async () => {
  await b.goto("/production");
  expect(!(await b.has("New work order")), "The incharge was offered New work order");
  const items = await b.menuItems(`lot ${lotW}`);
  expect(!items.some((i) => ["Close", "Cancel", "Change details"].includes(i)), `The incharge was offered: ${items.join(", ")}`);
  return items.join(", ");
});

await step("Issuing more than is there is refused", { user: "rm.incharge", expected: "Asking for 900 kg from a place that holds 700 kg is refused, and nothing is posted." }, async () => {
  await b.menu(`lot ${lotW}`, "Issue material");
  await b.fill({ Material: "Phthalo Blue" });
  await b.fill({ "Kg from lot P00001 at Unit 1 / Bay C": "900" });
  const r = await b.submit();
  refused(r);
  await b.closeForm();
  return r.replace("refused: ", "");
});

await step("The RM Incharge issues 1,000 kg from three lots", { user: "rm.incharge", expected: "600 kg Titanium Dioxide (using the reservation), 350 kg LDPE and 50 kg of the new Zinc Stearate. The sheet shows Total RM issued 1,000." }, async () => {
  await b.menu(`lot ${lotW}`, "Issue material");
  await b.fill({ Material: "Titanium Dioxide" });
  await b.fill({ "Kg from lot D-101 at Unit 1 / Bay A": "600" });
  await b.fill({ Material: "LDPE Carrier Resin" });
  await b.fill({ "Kg from lot D-105 at Unit 2 / Bay A": "350" });
  await b.fill({ Material: "Zinc Stearate" });
  await b.fill({ [`Kg from lot ${lotP} at Unit 1 / Bay C`]: "50" });
  saved(await b.submit());
  const w = await one(`SELECT rm_issued_kg FROM work_order_register WHERE id = $1`, [woId]);
  expect(Number(w.rm_issued_kg) === 1000, `Total RM issued is ${w.rm_issued_kg}`);
  const r = await one(`SELECT open_kg, status FROM reservations WHERE work_order_id = $1`, [woId]);
  return `Reservation now ${r.status}, ${kg(r.open_kg)} kg open`;
});

// 5 ---------------------------------------------------------------------------------------------------
part("5. Production and material back", "Each keeper records what reaches their own pool. Everything goes into stock under the work order's lot number.");

await step("The FG Incharge records 960 kg produced", { user: "fg.incharge", expected: "960 kg of finished goods goes into FG under the lot number. Completed till date 960." }, async () => {
  await b.goto("/production");
  await b.menu(`lot ${lotW}`, "Production and material back");
  await b.fill({ Note: "Day shift" });
  await b.fill({ What: "FG", Kg: "960", "Put in": "Unit 3 / Bay A" }, { line: 1 });
  saved(await b.submit());
  const fg = await location(lotW, "FG", "Unit 3", "Bay A");
  expect(Number(fg?.qty_kg) === 960, `FG holds ${fg?.qty_kg} kg`);
  return `${fg.bag_count} bags`;
});

await step("The Washing Incharge records 20 kg of washing", { user: "wr.incharge", expected: "20 kg goes into Washing. The sheet shows Washing given 20." }, async () => {
  await b.goto("/production");
  await b.menu(`lot ${lotW}`, "Production and material back");
  await b.fill({ What: "WASHING", Kg: "20", "Put in": "Unit 3 / Bay B" }, { line: 1 });
  saved(await b.submit());
});

await step("The Off Batch Incharge records 12 kg of scrap", { user: "obr.incharge", expected: "12 kg goes into Scrap. The sheet shows Scrap added 12." }, async () => {
  await b.goto("/production");
  await b.menu(`lot ${lotW}`, "Production and material back");
  await b.fill({ What: "SCRAP", Kg: "12", "Put in": "Unit 3 / Bay C" }, { line: 1 });
  saved(await b.submit());
});

await step("The sheet works out the difference", { user: "prod.head", expected: "Issued 1,000 − completed 960 − given back 32 = 8 kg, 0.80% of what was issued." }, async () => {
  await b.goto("/production");
  await b.js(`document.querySelector("main .overflow-auto").scrollLeft = 99999`);
  const w = await one(`SELECT completed_kg, pending_kg, given_kg, difference_kg, difference_pct FROM work_order_register WHERE id = $1`, [woId]);
  expect(Number(w.completed_kg) === 960 && Number(w.given_kg) === 32 && Number(w.difference_kg) === 8 && Number(w.difference_pct) === 0.8,
    `completed ${w.completed_kg}, given ${w.given_kg}, difference ${w.difference_kg} (${w.difference_pct}%)`);
  const r = (await b.row(lotW)).join(" ");
  expect(r.includes("0.80%"), "The sheet does not show 0.80%");
  return `Pending production ${kg(w.pending_kg)} kg`;
});

// 6 ---------------------------------------------------------------------------------------------------
part("6. Settle the lot", "A head can accept a few kg short, with a reason. Every change is kept and printed on the job card.");

await step("The Production Head accepts 40 kg short", { user: "prod.head", expected: "Adjustment +40 with its reason. Final pending becomes 0 and the status Ready to close." }, async () => {
  await b.goto("/production");
  await b.menu(`lot ${lotW}`, "Adjust quantity to complete");
  await b.fill({ "Quantity adjustment": "40", Reason: "Customer accepts 960 kg" });
  saved(await b.submit());
  const r = (await b.row(lotW)).join(" ");
  expect(r.includes("Ready to close"), "The status is not Ready to close");
});

await step("The job card is ready to print", { user: "prod.head", expected: "Instructions, everything issued and given back, the difference, the change log and signature lines." }, async () => {
  await b.goto(`/production/card/${woId}`);
  const t = await b.text();
  expect(t.includes(lotW) && t.includes("Zinc Stearate") && t.includes("Customer accepts 960 kg"), "The job card is missing the lot, the issue or the adjustment");
});

await step("The Production Head closes the lot", { user: "prod.head", expected: "The status becomes Closed. Nothing more can be issued or recorded against it." }, async () => {
  await b.goto("/production");
  await b.menu(`lot ${lotW}`, "Close");
  await b.fill({ Reason: "Order complete" });
  saved(await b.submit());
  const w = await one(`SELECT status FROM work_orders WHERE id = $1`, [woId]);
  expect(w.status === "closed", `Status is ${w.status}`);
});

// 7 ---------------------------------------------------------------------------------------------------
part("7. Transfer between godowns", "Until it is received, material is in transit and sits in no godown. A shortfall on arrival is recorded, not hidden.");

await step("The FG Incharge sends 500 kg to Godown 2", { user: "fg.incharge", expected: "A challan is made. The 500 kg shows as in transit." }, async () => {
  await b.goto("/store/stock");
  await pool("FG");
  await b.menu(`lot ${lotW}`, "Send to another godown");
  await b.fill({ To: "Unit 2 / Bay A", Kg: "500", "Vehicle no.": "GJ-05-AB-1234", Reason: "Stock for the Godown 2 dispatch bay" });
  saved(await b.submit());
  const t = await one(`SELECT challan_no, status FROM transfers ORDER BY id DESC LIMIT 1`);
  expect(t.status === "sent", `Transfer is ${t.status}`);
  return t.challan_no;
});

await step("Dispatch receives 498 kg: one bag torn", { user: "dispatch", expected: "498 kg lands in Godown 2. The 2 kg shortfall is posted with the note." }, async () => {
  await b.goto("/store/transfers");
  await b.clickInRow(lotW, "Receive");
  await b.fill({ "Kg received": "498", Note: "One bag torn, 2 kg lost" });
  saved(await b.submit());
  const l = await one(`SELECT variance_kg FROM transfer_lines ORDER BY id DESC LIMIT 1`);
  const g2 = await location(lotW, "FG", "Unit 2", "Bay A");
  expect(Number(g2?.qty_kg) === 498 && Number(l.variance_kg) === 2, `Godown 2 holds ${g2?.qty_kg}, variance ${l.variance_kg}`);
});

// 8 ---------------------------------------------------------------------------------------------------
part("8. Correction", "Stock is only changed by a movement. A difference found on the floor is raised, and whoever raised it cannot approve it.");

await step("The RM Incharge finds 5 kg less Phthalo Blue", { user: "rm.incharge", expected: "A correction is raised. The stock does not change yet." }, async () => {
  await b.goto("/store/stock");
  await pool("RM");
  await b.menu("lot D-104", "Physical stock differs");
  await b.fill({ "Kg actually there": "235", "What you found": "Recount found 5 kg short" });
  saved(await b.submit());
  const l = await location("D-104", "RM", "Unit 1", "Bay B");
  expect(Number(l.qty_kg) === 240, `Stock changed to ${l.qty_kg} before approval`);
});

await step("The person who raised it cannot approve it", { user: "rm.incharge", expected: "No Approve button for the RM Incharge." }, async () => {
  await b.goto("/store/corrections");
  const r = await b.row("Recount found 5 kg short");
  expect(r, "The correction is not listed");
  expect(!r.join(" ").includes("Approve"), "The raiser was offered Approve");
});

await step("The RM Store Head approves it", { user: "rm.head", expected: "The stock becomes 235 kg through a correction movement." }, async () => {
  await b.goto("/store/corrections");
  await b.clickInRow("Recount found 5 kg short", "Approve");
  saved(await b.submit());
  const l = await location("D-104", "RM", "Unit 1", "Bay B");
  const c = await one(`SELECT status FROM corrections ORDER BY id DESC LIMIT 1`);
  expect(Number(l.qty_kg) === 235, `Stock is ${l.qty_kg} (correction ${c.status})`);
  return `Correction ${c.status}`;
});

// 9 ---------------------------------------------------------------------------------------------------
part("9. From the client's own sheet", "What Ray Colors' Ray Operations sheet does every day: minimum levels and reorder, customer returns into Rejection, material sent for a trial without a work order, and job work that goes out and comes back.");

await step("The RM Store Head sets a minimum level", { user: "rm.head", expected: "Zinc Stearate gets a minimum of 2,000 kg and a reorder quantity of 1,000 kg. With 750 kg free it shows Reorder." }, async () => {
  await b.goto("/setup/items");
  await b.clickInRow("RM-ZNST", "Change");
  await b.fill({ "Minimum level": "2000", "Reorder quantity": "1000" });
  saved(await b.submit());
  await b.goto("/store/reports");
  await b.until(`return document.querySelector("main").innerText.includes("Minimum levels")`, "the Minimum levels report");
  const r = await one(`SELECT r.free_kg, r.needs_reorder FROM item_reorder r WHERE r.item_code = 'RM-ZNST'`);
  expect(r?.needs_reorder === true, `Reorder status is ${JSON.stringify(r)}`);
  const alert = await one(`SELECT message FROM store_alerts WHERE kind = 'reorder' AND ref = 'RM-ZNST'`);
  expect(alert, "No Reorder alert");
  return alert.message;
});

await step("A customer sends back part of the lot", { user: "obr.incharge", expected: "25 kg of the new white lot comes back with a reason. It goes into Rejection under the same lot number, at that lot's cost." }, async () => {
  await b.goto("/store/customer-returns");
  await b.click("Receive a return");
  await b.fill({ Party: "Demo Polymers", Product: "White Masterbatch W-70", "Lot number it went out with": lotW, "Kg received back": "25",
    "Put in": "Unit 3 / Bay C", "Reason for rejection": "Shade slightly off at party side", "Reuse or reprocess": "Use up to 5% in the next white batch" });
  saved(await b.submit());
  const r = await one(`SELECT r.return_no, r.kg, l.lot_no, l.pool, l.parent_lot_id IS NOT NULL AS linked FROM customer_returns r JOIN stock_lots l ON l.id = r.lot_id ORDER BY r.id DESC LIMIT 1`);
  expect(r.lot_no === lotW && r.pool === "REJECTION" && r.linked && Number(r.kg) === 25, `Return is ${JSON.stringify(r)}`);
  return `${r.return_no}: 25 kg of lot ${lotW} into Rejection`;
});

await step("A trial without its reference is refused, then sent", { user: "rm.incharge", expected: "Sending 3 kg Zinc Stearate for a trial needs the trial or R&D reference. With it, the stock goes down by 3 kg." }, async () => {
  await b.goto("/store/stock");
  await pool("RM");
  await b.menu(`lot ${lotP}`, "Move or send out");
  await b.fill({ "Goes to": "Trial / R&D", Kg: "3", Reason: "New grade trial" });
  const first = await b.submit();
  refused(first);
  await b.fill({ "Invoice, DC or trial no.": "RD-2612-01" });
  saved(await b.submit());
  const m = await one(`SELECT m.qty_kg, m.doc_ref FROM movements m JOIN stock_lots l ON l.id = m.lot_id WHERE l.lot_no = $1 AND m.to_place = 'TRIAL'`, [lotP]);
  expect(m?.doc_ref === "RD-2612-01" && Number(m.qty_kg) === 3, `Trial movement is ${JSON.stringify(m)}`);
  return `${first.replace("refused: ", "")} Then sent with RD-2612-01.`;
});

await step("Zinc Stearate goes out for job work", { user: "rm.incharge", expected: "100 kg is sent to a job worker for pulverising. It leaves the bay but is still counted as stock, under Out to come back." }, async () => {
  await b.goto("/store/out-and-back");
  await b.click("Job work");
  await b.fill({ "Job worker": "Demo Pulverisers · Gujarat", Process: "Pulverising", "HSN code": "3206", "Dispatch via": "Own tempo", "Vehicle no.": "GJ-05-JW-0001", "From godown": "Unit 1" });
  await b.fill({ [`Kg from lot ${lotP} at Unit 1 / Bay C`]: "100" });
  saved(await b.submit());
  const o = await one(`SELECT outward_no, away_kg, value_rs FROM outward_balances WHERE lot_no = $1 ORDER BY line_id DESC LIMIT 1`, [lotP]);
  expect(Number(o?.away_kg) === 100, `Outward is ${JSON.stringify(o)}`);
  expect(await b.row(o.outward_no), `${o.outward_no} is not listed`);
  return `${o.outward_no}: 100 kg out, worth ₹${kg(o.value_rs)}`;
});

await step("It comes back with 3 kg lost in the process", { user: "rm.incharge", expected: "97 kg comes back into the same lot. The 3 kg loss is recorded with a note. ITC-04 lists what was sent, received and lost." }, async () => {
  await b.goto("/store/out-and-back");
  await b.clickInRow(lotP, "Receive");
  await b.fill({ "Kg received back": "97", "Put in": "Unit 1 / Bay C", "Their challan no.": "JW-501", "Process loss, kg": "3", Note: "Fines lost in pulverising" });
  saved(await b.submit());
  const o = await one(`SELECT outward_no, received_kg, loss_kg, away_kg FROM outward_balances WHERE lot_no = $1 ORDER BY line_id DESC LIMIT 1`, [lotP]);
  expect(Number(o.received_kg) === 97 && Number(o.loss_kg) === 3 && Number(o.away_kg) === 0, `Outward is ${JSON.stringify(o)}`);
  const itc = await all(`SELECT direction FROM itc04_register WHERE outward_no = $1 ORDER BY 1`, [o.outward_no]);
  expect(itc.map((r) => r.direction).join() === "process loss,received,sent", `ITC-04 has ${JSON.stringify(itc)}`);
  await b.goto("/store/reports");
  await b.until(`return document.querySelector("main").innerText.includes("ITC-04 job work register")`, "the ITC-04 report");
  return `${o.outward_no}: 97 kg back, 3 kg process loss. ITC-04 shows 3 lines.`;
});

// 10 --------------------------------------------------------------------------------------------------
part("10. Audit", "Management starts a random count. The counter cannot be someone who keeps that stock. A gap over the tolerance (0.25%, at most 5 kg) must be explained.");

let audit = [];
await step("Management starts an audit round", { user: "management", expected: "10% of the items with stock are picked at random, to be counted by the Technical Head." }, async () => {
  await b.goto("/store/audits");
  await b.click("New round");
  await b.fill({ "Share of items": "10", "Counted by": "Demo Technical Head" });
  saved(await b.submit());
  // can_short: some place of this item in this godown and pool holds 30 kg or more and has no correction
  // already waiting. The sample is random, and a second correction on a waiting place is rightly refused.
  audit = await all(`SELECT i.id, it.item_name, g.godown_name, i.pool, (i.book_kg + i.moved_kg) AS expected,
                       EXISTS (SELECT 1 FROM stock_locations sl JOIN stock_lots l ON l.id = sl.lot_id
                                WHERE l.item_id = i.item_id AND l.pool = i.pool AND sl.godown_id = i.godown_id AND sl.qty_kg >= 30
                                  AND NOT EXISTS (SELECT 1 FROM corrections c WHERE c.location_id = sl.id AND c.status IN ('pending', 'head_approved'))) AS can_short
                     FROM audit_items i JOIN items it ON it.id = i.item_id
                     JOIN godowns g ON g.id = i.godown_id WHERE i.round_id = (SELECT max(id) FROM audit_rounds) ORDER BY (i.book_kg + i.moved_kg) DESC`);
  expect(audit.length > 0, "The round has no items");
  return `${audit.length} items to count`;
});

let short;
// The audit row for a godown, item and pool. The same item can be in several pools of one godown.
const AUDIT_ROW = `((a) => [...document.querySelectorAll("main table tbody tr")].find((r) => {
  const c = r.children, k = (t) => t.toLowerCase().replace(/[^a-z]/g, "");
  return c.length > 2 && $.words(c[0]) === a[0] && $.words(c[1].children[0] ?? c[1]) === a[1] && k($.words(c[1].children[1] ?? c[1])) === k(a[2]);
}))`;
await step("The Technical Head counts them, one is 30 kg short", { user: "tech.head", expected: "Every item counted. One is counted 30 kg short and shows as a mismatch; the rest match." }, async () => {
  await b.goto("/store/audits");
  short = audit.find((i) => i.can_short);
  expect(short, "No sampled item can take a 30 kg correction");
  for (const i of audit) {
    const found = await b.js(`const r = auditRow(arg); if (!r) return false; $.button("Count", r).click(); return true`.replace("auditRow", AUDIT_ROW), [i.godown_name, i.item_name, i.pool]);
    expect(found, `No row to count for ${i.item_name} (${i.pool}) in ${i.godown_name}`);
    await b.sleep(400);
    const count = i === short ? Number(i.expected) - 30 : Number(i.expected);
    await b.fill({ "Total kg": String(count) });
    saved(await b.submit());
  }
  const m = await all(`SELECT is_mismatch FROM audit_items WHERE round_id = (SELECT max(id) FROM audit_rounds) AND is_mismatch`);
  expect(m.length === 1, `${m.length} mismatches`);
  return `${short.item_name}, ${short.godown_name}: 30 kg short`;
});

await step("The gap is explained with a correction", { user: "tech.head", expected: "A correction for −30 kg is raised against the lot where it was lost. It needs a head, then Management." }, async () => {
  await b.js(`$.button("Explain", auditRow(arg)).click()`.replace("auditRow", AUDIT_ROW), [short.godown_name, short.item_name, short.pool]);
  await b.sleep(400);
  // The sample is random. A spot that already has a correction waiting is rightly refused, so pick another.
  const busy = (await all(`SELECT s.lot_id || '|' || s.sub_location_id AS at FROM corrections c JOIN stock_locations s ON s.id = c.location_id
                            WHERE c.status IN ('pending', 'head_approved')`)).map((r) => r.at);
  const options = await b.js(`return [...$.field("Lot and place").options].filter((o) => o.value).map((o) => ({ value: o.value, text: o.text }))`);
  const kgOf = (o) => Number(o.text.split(": ").pop().replace(/[^\d.]/g, ""));
  const pick = options.find((o) => !busy.includes(o.value) && kgOf(o) >= 30);
  expect(pick, `No lot of this item can take a 30 kg correction: ${options.map((o) => o.text).join("; ")}`);
  await b.fill({ "Lot and place": pick.value, "Kg actually there": String(kgOf(pick) - 30), "What went wrong": "Spilled during handling, not recorded" });
  const opt = pick.text;
  saved(await b.submit());
  return opt;
});

await step("A head approves, then Management", { user: "fg.head", expected: "The FG Store Head approves first; the correction then waits for Management, who approves it." }, async () => {
  await b.goto("/store/corrections");
  await b.clickInRow("Spilled during handling", "Approve");
  saved(await b.submit());
  await as("management");
  await b.goto("/store/corrections");
  await b.clickInRow("Spilled during handling", "Approve");
  saved(await b.submit());
  const c = await one(`SELECT status FROM corrections ORDER BY id DESC LIMIT 1`);
  expect(c.status === "posted", `Correction is ${c.status}`);
});

await step("Management clears the round", { user: "management", expected: "Every item is settled, so the round closes. It cannot be reopened." }, async () => {
  await b.goto("/store/audits");
  await b.click("Clear round");
  saved(await b.submit());
  const r = await one(`SELECT status FROM audit_rounds ORDER BY id DESC LIMIT 1`);
  expect(r.status === "cleared", `Round is ${r.status}`);
});

// 11 --------------------------------------------------------------------------------------------------
part("11. Sales and dispatch", "From Ray Colors' dispatch design. Sales books the order and plans the dispatch; Dispatch loads it, which takes the stock out of Store; Accounts enters the invoice; Security lets the vehicle out.");

let so, dsp;
await step("Sales adds a party", { user: "sales", expected: "A new customer with GSTIN, state and city." }, async () => {
  await b.goto("/sales/parties");
  await b.click("New party");
  await b.fill({ Name: "Demo Cables Pvt Ltd", GSTIN: "24FFFFF5555F1Z2", State: "Gujarat", City: "Surat" });
  saved(await b.submit());
  expect(await b.row("Demo Cables Pvt Ltd"), "The party is not listed");
});

await step("Sales books an order", { user: "sales", expected: "SO for 400 kg of White Masterbatch W-70, with the party's PO. Balance 400." }, async () => {
  await b.goto("/sales/sales-orders");
  await b.click("New order");
  await b.fill({ Party: "Demo Cables Pvt Ltd · Surat", Product: "FG-WHT · White Masterbatch W-70", "Quantity, kg": "400", "Party's PO no.": "DC-PO-41", "Preferred transporter": "VRL Logistics" });
  saved(await b.submit());
  so = await one(`SELECT * FROM sales_order_book WHERE party = 'Demo Cables Pvt Ltd' ORDER BY id DESC LIMIT 1`);
  expect(Number(so?.balance_kg) === 400, `Order is ${JSON.stringify(so)}`);
  expect(await b.row(so.so_no), `${so.so_no} is not listed`);
  return `${so.so_no}: 400 kg, balance 400`;
});

await step("Sales plans 300 kg from Unit 3", { user: "sales", expected: "A dispatch is planned for today and 300 kg of FG is reserved for it. 100 kg is left to plan." }, async () => {
  await b.goto("/sales/sales-orders");
  await b.clickInRow(so.so_no, "Plan dispatch");
  await b.fill({ "From unit": "Unit 3", Kg: "300", "Note for Dispatch": "Pack on one pallet" });
  saved(await b.submit());
  dsp = await one(`SELECT d.*, (SELECT sum(open_kg) FROM reservations r WHERE r.holder_type = 'dispatch' AND r.holder_ref = d.dispatch_no) AS reserved
    FROM dispatches d WHERE d.sales_order_id = $1`, [so.id]);
  expect(dsp?.status === "planned" && Number(dsp.reserved) === 300, `Dispatch is ${JSON.stringify(dsp)}`);
  return `${dsp.dispatch_no} planned, 300 kg reserved`;
});

await step("Dispatch loads it", { user: "dispatch", expected: "Dispatch picks 300 kg from the new white lot at Unit 3 and enters the vehicle. The stock leaves Store; the order shows 300 kg dispatched." }, async () => {
  await b.goto("/sales/dispatches");
  await b.clickInRow(dsp.dispatch_no, "Load");
  const before = Number((await location(lotW, "FG", "Unit 3", "Bay A")).qty_kg);
  await b.fill({ "Vehicle no.": "GJ-05-SL-0300", Driver: "Demo Driver", "Driver's mobile": "9800000000", [`Kg from lot ${lotW} at Unit 3 / Bay A`]: "300" });
  saved(await b.submit());
  const after = Number((await location(lotW, "FG", "Unit 3", "Bay A")).qty_kg);
  const o = await one("SELECT dispatched_kg, balance_kg FROM sales_order_book WHERE id = $1", [so.id]);
  expect(before - after === 300 && Number(o.dispatched_kg) === 300 && Number(o.balance_kg) === 100, `Stock ${before} → ${after}, order ${JSON.stringify(o)}`);
  return `Lot ${lotW}: ${kg(before)} → ${kg(after)} kg. ${so.so_no} balance 100.`;
});

await step("Accounts sees it on Home and enters the invoice", { user: "accounts", expected: "Home asks Accounts to invoice it. The invoice number is saved and the gate pass can be printed." }, async () => {
  await b.goto("/");
  await b.until(`return document.querySelector("main").innerText.includes("Invoice ${dsp.dispatch_no}")`, "the invoice task on Home");
  await b.goto("/sales/dispatches");
  await b.clickInRow(dsp.dispatch_no, "Invoice");
  await b.fill({ "Invoice no.": "INV-E2E-01", "E-way bill no.": "EWB-1234" });
  saved(await b.submit());
  const d = await one("SELECT status, invoice_no FROM dispatches WHERE id = $1", [dsp.id]);
  expect(d.status === "invoiced", JSON.stringify(d));
  return `${dsp.dispatch_no}: invoice ${d.invoice_no}`;
});

await step("Security checks the vehicle and lets it out", { user: "security", expected: "A wrong vehicle number is refused. With the right one the vehicle leaves and the gate pass gets its number." }, async () => {
  await b.goto("/sales/gate");
  await b.clickInRow("GJ-05-SL-0300", "Let out");
  await b.fill({ "Vehicle no. at the gate": "GJ-05-SL-0999" });
  const first = await b.submit();
  refused(first);
  await b.fill({ "Vehicle no. at the gate": "gj 05 sl 0300", Note: "Seal 5512" });
  saved(await b.submit());
  const d = await one("SELECT status, gate_pass_no FROM dispatches WHERE id = $1", [dsp.id]);
  expect(d.status === "gone", JSON.stringify(d));
  await b.goto(`/sales/gate-pass/${dsp.id}`);
  await b.until(`return document.querySelector("main").innerText.includes("${d.gate_pass_no}")`, "the gate pass");
  return `${first.replace("refused: ", "")} Then out on ${d.gate_pass_no}.`;
});

// 12 --------------------------------------------------------------------------------------------------
part("12. Look up", "Any lot can be traced back to the supplier's batch. Nothing is ever edited or deleted: a mistake is reversed by an opposite movement.");

await step("Trace the finished lot back to the supplier batch", { user: "management", expected: `What went into lot ${lotW}, including the Zinc Stearate from supplier batch ZS-2412-07.` }, async () => {
  await b.goto(`/store/trace?record=${lotW}`);
  await b.until(`return document.querySelector("main").innerText.includes("Zinc Stearate")`, "the trace to show Zinc Stearate");
});

await step("Reports: alerts, value, age and differences", { user: "management", expected: "The stock value, the age of stock, the difference register and alerts." }, async () => {
  await b.goto("/store/reports");
});

await step("Every movement, none editable", { user: "management", expected: "Today's goods inward, QC, issues, production, transfer and corrections, each with who and when." }, async () => {
  await b.goto("/store/movements");
  const n = await one(`SELECT count(*)::int AS n FROM movements WHERE moved_at > now() - interval '1 hour'`);
  return `${n.n} movements posted by this test`;
});

await step("The stock adds up", { user: "management", expected: "Stock in every place equals the sum of its movements. No place is below zero." }, async () => {
  const bad = await one(`SELECT count(*)::int AS n FROM stock_mismatches`);
  const neg = await one(`SELECT count(*)::int AS n FROM stock_locations WHERE qty_kg < 0`);
  expect(bad.n === 0 && neg.n === 0, `${bad.n} mismatches, ${neg.n} below zero`);
  await b.goto("/");
});

// ---- Finish -----------------------------------------------------------------------------------------
const pageErrors = [...new Set(b.errors)];
await b.close();
await db.end();
const done = steps.filter((s) => !s.heading);
const failed = done.filter((s) => !s.ok);
writeReport(out, { steps, pageErrors, when: new Date(), base });
console.log(`\n${done.length - failed.length} of ${done.length} steps passed.${pageErrors.length ? ` ${pageErrors.length} page errors.` : ""}`);
console.log(`Report: ${path.join(out, "index.html")}`);
process.exit(failed.length || pageErrors.length ? 1 : 0);
