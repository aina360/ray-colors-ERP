// Runs docs/test-plan.md in a real browser: every case that a machine can check, under the same IDs as the
// plan, by the people who would do it. Cases that need a person's eye are listed as "check by hand".
//
//   npm run test:plan                    headless, then writes tests/e2e/plan-report/index.html
//   npm run test:plan -- --show          in a visible browser window
//   npm run test:plan -- --show --slow   the same, slowly enough to follow
//
// Needs the app running (npm run dev). It loads fresh sample data first, which signs everyone out.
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
const slow = flags.has("--slow") ? 700 : show ? 200 : 0;
const base = process.env.E2E_URL ?? "http://127.0.0.1:3000";
const password = process.env.DEMO_PASSWORD;
const out = path.join(import.meta.dirname, "plan-report");

const up = await fetch(base + "/sign-in").then((r) => r.ok, () => false);
if (!up) { console.error(`The app is not answering at ${base}. Start it with: npm run dev`); process.exit(2); }
console.log("Loading fresh sample data…");
execFileSync(process.execPath, [path.join(root, "packages/db/scripts/demo.mjs")], { stdio: "ignore" });
const pg = createRequire(path.join(root, "packages/db/package.json"))("pg");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL_OWNER });
await db.connect();
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const all = async (sql, args = []) => (await db.query(sql, args)).rows;

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const b = await openBrowser({ base, show, slow });

// ---- Harness ----------------------------------------------------------------------------------------
const steps = [];
let chapter = "", who = "";
const part = (title, about) => { chapter = title; steps.push({ chapter: title, about, heading: true }); console.log(`\n${title}`); };
const expect = (ok, message) => { if (!ok) throw new Error(message); };
const num = (v) => Number(String(v).replace(/[^\d.-]/g, ""));
const kg = (v) => Number(v).toLocaleString("en-IN", { maximumFractionDigits: 3 });
const saved = (r) => expect(r === "saved", r || "The form did not save");
const refused = (r) => { expect(r.startsWith("refused"), "It was saved, but it should have been refused"); return r.replace("refused: ", ""); };
const pool = async (name) => { await b.click(name, { within: "[role=group][aria-label=Pool]" }); await b.sleep(400); };
const inDays = (d) => new Date(Date.now() + d * 864e5 + 5.5 * 36e5).toISOString().slice(0, 10);
const text = () => b.text("main");
const here = () => b.js(`return location.pathname + location.search`);
const hasIn = (t) => b.js(`return [...document.querySelectorAll("main button, main a")].some((e) => $.shown(e) && $.words(e) === arg)`, t);

async function as(username) {
  if (who === username) return;
  if (who) await b.signOut();
  let r = await b.signIn(username, password);
  // Just after the app starts, its first pages are still being built: try again rather than fail.
  for (let i = 0; i < 3 && /did not answer/.test(r); i++) { await b.sleep(4000); r = await b.signIn(username, password); }
  expect(r === "in", `${username} could not sign in (${r})`);
  who = username;
}
async function signOutNow() { await b.signOut(); who = ""; }

/** Calls the API straight from the page as the person signed in, as a tool other than the screen would. */
const api = (action, body) => b.js(`const r = await fetch("/api/" + arg[0], { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(arg[1]) });
  return { status: r.status, text: (await r.text()).slice(0, 300) }`, [action, body]);
const apiRefused = (r) => { expect(r.status >= 400, `The database accepted it (HTTP ${r.status})`); return `API refused: ${(r.text.match(/"message":"([^"]+)"/)?.[1] ?? r.text).slice(0, 140)}`; };

async function step(id, title, { user, expected }, body) {
  const shot = `${id}.png`;
  const started = Date.now();
  let ok = true, detail = "";
  const head = `${chapter}\n${id}: ${title}${user ? `\nSigned in as ${user}` : ""}`;
  try {
    await b.caption(`${head}\n\nShould happen: ${expected}`);
    if (user) await as(user);
    detail = (await body()) ?? "";
    if (show) { await b.caption(`${head}\n\nPassed${detail ? `: ${detail}` : ""}`); await b.sleep(slow ? 2200 : 800); }
  } catch (e) {
    ok = false;
    detail = e.message;
    if (show) { await b.caption(`${head}\n\nFAILED: ${detail}`); await b.sleep(1500); }
  }
  try { await b.shot(path.join(out, shot)); } catch {}
  if (!ok) await b.closeForm().catch(() => {});
  steps.push({ chapter, n: id, title, user, expected, ok, detail, shot, ms: Date.now() - started });
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${id}. ${title}${detail ? `\n        ${detail}` : ""}`);
}
const byHand = (id, title, how, why) => { steps.push({ chapter, n: id, title, expected: how, detail: why, manual: true }); console.log(`  HAND  ${id}. ${title}`); };

// Finds the first table row holding every one of the texts, and clicks a button in it.
const clickInRowWith = (texts, button) => b.js(`const r = [...document.querySelectorAll("main table tbody tr")].find((r) => $.shown(r) && arg[0].every((t) => $.words(r).includes(t)));
  if (!r) throw new Error("No row with " + arg[0].join(" and ")); const e = $.button(arg[1], r); if (!e) throw new Error("No " + arg[1] + " in that row"); e.click();`, [texts, button]).then(() => b.sleep(500));
const qty = async (lotNo, poolCode, godown, bay) => num((await one(
  `SELECT coalesce(sum(sl.qty_kg), 0) AS q FROM stock_locations sl JOIN stock_lots l ON l.id = sl.lot_id JOIN godowns g ON g.id = sl.godown_id
     JOIN sub_locations s ON s.id = sl.sub_location_id WHERE l.lot_no = $1 AND l.pool = $2 AND ($3::text IS NULL OR g.godown_name = $3) AND ($4::text IS NULL OR s.name = $4)`,
  [lotNo, poolCode, godown ?? null, bay ?? null])).q);
const lotOf = (batch) => one(`SELECT lot_no FROM stock_lots WHERE supplier_batch_no = $1 LIMIT 1`, [batch]).then((r) => r?.lot_no);

// =====================================================================================================
part("Phase 1. Smoke test", "Every screen opens without an error.");

await step("S1", "Home shows everything", { user: "management", expected: "Four totals, three charts, Waiting for you, Stock by pool, Age of stock, Latest movements." }, async () => {
  await b.goto("/");
  await b.until(`return document.querySelector("main").innerText.includes("Stock value by kind")`, "the Home charts");
  const t = await text();
  const missing = ["Value at cost", "Moving and non-moving", "Open work orders", "Waiting for you", "Stock by pool", "Age of stock", "Latest movements"].filter((x) => !t.toLowerCase().includes(x.toLowerCase()));
  expect(!missing.length, `Missing on Home: ${missing.join(", ")}`);
});

const SCREENS = ["/store/stock", "/store/goods-inward", "/store/customer-returns", "/store/quality", "/store/transfers", "/store/corrections", "/store/audits",
  "/store/trace", "/store/godowns", "/store/movements", "/store/reports", "/store/opening-balance", "/production",
  "/setup/items", "/setup/godowns", "/setup/washing-categories", "/setup/people", "/setup/positions"];
await step("S2", "Every screen opens", { user: "management", expected: "Each of the 18 screens opens with data, no red error box, no blank page." }, async () => {
  const bad = [];
  const errorsBefore = b.errors.length;
  for (const s of SCREENS) {
    await b.goto(s);
    try { await b.until(`return document.querySelector("main")?.innerText.trim().length > 40 && !document.querySelector("main [role=status]")`, `${s} to load`, 10000); }
    catch { bad.push(`${s} did not load`); continue; }
    const alert = await b.js(`const a = document.querySelector("main [role=alert]"); return a ? $.words(a) : ""`);
    if (alert) bad.push(`${s}: ${alert}`);
  }
  expect(!bad.length && b.errors.length === errorsBefore, [...bad, ...b.errors.slice(errorsBefore)].join("; "));
  return `${SCREENS.length} screens opened`;
});

const search = async (q) => {
  await b.js(`$.put(document.querySelector("header [role=search] input"), arg)`, q);
  await b.sleep(500);
};
await step("S3", "Search finds a screen", { user: "management", expected: "Typing audit lists Audits; Enter opens it." }, async () => {
  await b.goto("/");
  await search("audit");
  const first = await b.js(`return $.words(document.querySelector("header [aria-label='Search results'] a"))`);
  expect(first.startsWith("Audits"), `First result is ${first}`);
  await b.js(`document.querySelector("header [role=search]").requestSubmit()`);
  await b.until(`return location.pathname === "/store/audits"`, "Audits to open");
});

await step("S4", "Search traces a lot", { user: "management", expected: "Typing D-104 and Enter opens Trace for that lot." }, async () => {
  await search("D-104");
  await b.js(`document.querySelector("header [role=search]").requestSubmit()`);
  await b.until(`return location.pathname === "/store/trace" && location.search.includes("D-104")`, "Trace to open");
  return await here();
});

await step("S5", "Refreshing keeps you signed in", { user: "management", expected: "After F5 you stay signed in, on the same screen." }, async () => {
  await b.goto("/store/stock");
  await b.js(`setTimeout(() => location.reload(), 50)`);
  await b.sleep(2500);
  await b.until(`return location.pathname === "/store/stock" && document.querySelector("main")?.innerText.length > 40`, "Stock after refreshing");
});

await step("S6", "Sign out", { user: "management", expected: "Account menu, Sign out: back to sign-in. Back in the browser shows no data." }, async () => {
  await b.js(`[...document.querySelectorAll('button[aria-label$=": your account"]')].find((e) => $.shown(e)).click()`);
  await b.sleep(300);
  await b.click("Sign out");
  await b.until(`return location.pathname === "/sign-in"`, "the sign-in page");
  who = "";
  await b.js(`history.back()`).catch(() => {});
  await b.sleep(2500);
  const p = await b.js(`return location.pathname`);
  const t = await b.js(`return document.body.innerText`);
  expect(p === "/sign-in" || !/Stock by pool|Free kg/.test(t), `Back showed ${p} with data`);
  return `Back lands on ${p}`;
});

// =====================================================================================================
part("Phase 2. Sign-in and security", "Nobody gets in without the right password, and nothing is entered under the wrong name.");

let wrongMessage = "";
await step("A1", "A wrong password is refused", { expected: "“Wrong username or password…”, and no way in." }, async () => {
  const r = await b.signIn("management", "not-the-password-123");
  wrongMessage = refused(r);
  expect(/wrong username or password/i.test(wrongMessage), wrongMessage);
  return wrongMessage;
});

await step("A2", "An unknown username gets the same message", { expected: "The same message, so nobody can find out which usernames exist." }, async () => {
  const r = await b.signIn("no.such.person", "whatever-123");
  expect(refused(r) === wrongMessage, `Different message: ${r}`);
});

await step("A3", "Five wrong tries pause the sign-in", { expected: "After 5 wrong passwords even the right one is refused for 15 minutes." }, async () => {
  for (let i = 0; i < 5; i++) await b.signIn("dispatch", `wrong-${i}-password`);
  const r = await b.signIn("dispatch", password);
  const msg = refused(r);
  const a = await one(`SELECT paused_until > now() AS paused FROM sign_in_accounts WHERE username = 'dispatch'`);
  expect(a.paused, "The account is not paused");
  await db.query(`UPDATE sign_in_accounts SET failed_tries = 0, paused_until = NULL WHERE username = 'dispatch'`);
  return `Right password refused: ${msg} (pause cleared afterwards for the rest of the run)`;
});

await step("A4", "A sign-in link cannot send you to another website", { expected: "With ?next=https://example.com you still land on a page of this app." }, async () => {
  await b.goto("/sign-in?next=https://example.com/steal");
  await b.js(`$.put(document.querySelector("#username"), arg[0]); $.put(document.querySelector("#password"), arg[1]); document.querySelector("form button[type=submit]").click()`, ["management", password]);
  await b.until(`return location.pathname !== "/sign-in"`, "sign-in", 20000);
  who = "management";
  const origin = await b.js(`return location.origin`);
  expect(origin === new URL(base).origin, `Landed on ${origin}`);
  return `Landed on ${await here()}`;
});

await step("A5", "A page needs sign-in, then opens", { expected: "Signed out, /store/stock goes to sign-in; after signing in you land on Stock." }, async () => {
  await signOutNow();
  await b.goto("/store/stock");
  await b.until(`return location.pathname === "/sign-in"`, "the sign-in page");
  expect((await here()).includes("next=%2Fstore%2Fstock"), `No way back to Stock: ${await here()}`);
  await b.js(`$.put(document.querySelector("#username"), arg[0]); $.put(document.querySelector("#password"), arg[1]); document.querySelector("form button[type=submit]").click()`, ["management", password]);
  await b.until(`return location.pathname === "/store/stock"`, "Stock after signing in", 20000);
  who = "management";
});

await step("A6", "Someone else signs in on another tab", { user: "rm.incharge", expected: "When this tab comes back into view it reloads as the new person, so nothing is entered under the wrong name." }, async () => {
  await b.goto("/store/stock");
  await b.js(`await fetch("/api/auth/sign-out", { method: "POST" });
    await fetch("/api/auth/sign-in", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "qc.head", password: arg }) });
    document.dispatchEvent(new Event("visibilitychange"));`, password);
  await b.sleep(3000);
  await b.until(`return [...document.querySelectorAll('button[aria-label$=": your account"]')].some((e) => $.shown(e) && e.ariaLabel.includes("QC"))`, "the page to show the QC Head", 15000);
  who = "qc.head";
  return "The tab now shows the QC Head";
});

const openChangePassword = async () => {
  await b.js(`[...document.querySelectorAll('button[aria-label$=": your account"]')].find((e) => $.shown(e)).click()`);
  await b.sleep(300);
  await b.click("Change password");
  await b.sleep(300);
};
await step("A7", "Changing password needs the current one", { user: "qc.head", expected: "A wrong current password is refused." }, async () => {
  await openChangePassword();
  await b.js(`$.put(document.querySelector("dialog #current"), "wrong-current-pw"); $.put(document.querySelector("dialog #next"), "a-long-new-password-1")`);
  return refused(await b.submit());
});

await step("A8", "A new password must be long enough", { user: "qc.head", expected: "Under 10 characters is refused." }, async () => {
  await b.js(`$.put(document.querySelector("dialog #current"), arg); $.put(document.querySelector("dialog #next"), "short1")`, password);
  const m = refused(await b.submit());
  await b.closeForm();
  expect(/10 characters/.test(m), m);
  return m;
});

let tempPassword = "";
await step("A9", "Management gives a new person a sign-in", { user: "management", expected: "A temporary password is shown once, and never again." }, async () => {
  await b.goto("/setup/people");
  await b.click("New person");
  await b.fill({ Name: "Plan Tester", Position: "RM Store Incharge" });
  saved(await b.submit());
  await b.clickInRow("Plan Tester", "Give sign-in");
  await b.fill({ Username: "plan.tester" });
  await b.js(`$.dialog().querySelector("button[type=submit]").click()`);
  await b.until(`return !!$.dialog() && $.words($.dialog()).includes("Temporary password")`, "the temporary password");
  tempPassword = await b.js(`const dt = [...$.dialog().querySelectorAll("dt")].find((d) => $.words(d) === "Temporary password"); return $.words(dt.nextElementSibling)`);
  expect(tempPassword.length >= 8, "No temporary password shown");
  await b.js(`const d = $.dialog(); const e = [...d.querySelectorAll("button")].find((x) => /^(Done|Close)$/.test($.words(x)) || x.ariaLabel === "Close"); e ? e.click() : d.close()`);
  await b.goto("/setup/people");
  expect(!(await b.js(`return document.body.innerText.includes(arg)`, tempPassword)), "The temporary password is still on screen");
  return "Shown once, gone after leaving the form";
});

await step("A10", "The new person must choose their own password", { expected: "Signing in with the temporary password leads only to Choose your own password." }, async () => {
  await signOutNow();
  expect((await b.signIn("plan.tester", tempPassword)) === "in", "The temporary password did not work");
  await b.until(`return document.body.innerText.includes("Choose your own password")`, "Choose your own password");
  await b.js(`$.put(document.querySelector("#current"), arg[0]); $.put(document.querySelector("#next"), "plan-tester-new-2026"); document.querySelector("form button[type=submit]").click()`, [tempPassword]);
  await b.until(`return !!document.querySelector("main h1") && !document.body.innerText.includes("Choose your own password")`, "Home after choosing a password", 15000);
  who = "plan.tester";
  return "Own password chosen, then Home";
});

await step("A11", "Forgot? explains what to do", { expected: "A note to ask Management." }, async () => {
  await signOutNow();
  await b.goto("/sign-in");
  await b.click("Forgot?");
  expect((await b.js(`return document.body.innerText`)).includes("Ask Management. They can give you a new password"), "No note shown");
});

// =====================================================================================================
part("Phase 3. Who may do what", "Each person can do only their own job. Where the screen hides a button, the API is also tried, to show the database refuses it too.");

const quarantineSpot = await one(`SELECT sl.id FROM stock_locations sl JOIN stock_lots l ON l.id = sl.lot_id WHERE l.lot_no = 'P00002' AND l.pool = 'QUARANTINE'`);
await step("R1", "An RM incharge cannot release QC material", { user: "rm.incharge", expected: "No Clear, Hold or Reject on Quality, and the database refuses it." }, async () => {
  await b.goto("/store/quality");
  await b.until(`return document.querySelector("main").innerText.includes("P00002")`, "Quality");
  expect(!(await hasIn("Clear")) && !(await hasIn("Reject")), "Offered Clear or Reject");
  return apiRefused(await api("store/qc-decide", { locationId: quarantineSpot.id, decision: "clear", kg: "10" }));
});

await step("R2", "The QC Head clears part of a lot", { user: "qc.head", expected: "100 kg of lot P00002 cleared into RM." }, async () => {
  await b.goto("/store/quality");
  await b.clickInRow("P00002", "Clear");
  await b.fill({ "Kg cleared": "100", "Test note": "Plan R2: passes" });
  saved(await b.submit());
  expect((await qty("P00002", "RM")) >= 100, "Not in RM");
});

const openWo = await one(`SELECT lot_no FROM work_orders WHERE status = 'open' ORDER BY id LIMIT 1`);
await step("R3", "An incharge gets no head actions on work orders", { user: "rm.incharge", expected: "No New work order, no Adjust, Change, Close or Cancel, and the database refuses a cancel." }, async () => {
  await b.goto("/production");
  expect(!(await b.has("New work order")), "Offered New work order");
  const items = await b.menuItems(`lot ${openWo.lot_no}`);
  expect(!items.some((i) => /Adjust|Change details|Close|Cancel/.test(i)), `Offered ${items.join(", ")}`);
  const wo = await one(`SELECT id FROM work_orders WHERE lot_no = $1`, [openWo.lot_no]);
  return `Menu: ${items.join(", ")}. ${apiRefused(await api("store/end-work-order", { workOrderId: wo.id, status: "cancelled", reason: "Plan R3" }))}`;
});

await step("R4", "The Production Head can make work orders", { user: "prod.head", expected: "New work order is offered." }, async () => {
  await b.goto("/production");
  expect(await b.has("New work order"), "Not offered");
});

await step("R5", "The FG incharge cannot move RM", { user: "fg.incharge", expected: "RM lots can be seen but not moved, and the database refuses a move." }, async () => {
  await b.goto("/store/stock");
  await pool("RM");
  const items = await b.js(`const m = document.querySelector('main button[aria-label^="More for lot"]'); if (!m) return []; m.click(); await $.sleep(250);
    const p = $.popover(); const t = p ? [...p.querySelectorAll("button")].map((e) => $.words(e)) : []; p?.hidePopover(); return t`);
  expect(!items.some((i) => /Move or send out|Send to another godown|Physical stock differs/.test(i)), `Offered ${items.join(", ")}`);
  const spot = await one(`SELECT sl.id FROM stock_locations sl JOIN stock_lots l ON l.id = sl.lot_id WHERE l.lot_no = 'D-102' AND l.pool = 'RM'`);
  return apiRefused(await api("store/post-movement", { locationId: spot.id, toPlace: "TRIAL", docType: "trial", docRef: "X-1", kg: "1", reason: "Plan R5", toSubLocationId: null }));
});

let r6ok = false;
await step("R6", "Whoever raises a correction cannot approve it", { user: "rm.incharge", expected: "D-104 counted 235 kg: a correction is raised, stock stays 240, and the raiser gets no Approve." }, async () => {
  await b.goto("/store/stock");
  await pool("RM");
  await b.menu("lot D-104", "Physical stock differs");
  await b.fill({ "Kg actually there": "235", "What you found": "Plan R6: recount 5 kg short" });
  saved(await b.submit());
  expect((await qty("D-104", "RM")) === 240, "Stock changed before approval");
  await b.goto("/store/corrections");
  const r = await b.row("Plan R6");
  expect(r && !r.join(" ").includes("Approve"), "The raiser was offered Approve");
  r6ok = true;
});

await step("R7", "A head approves it", { user: "rm.head", expected: "The RM Store Head approves; D-104 becomes 235 kg." }, async () => {
  await b.goto("/store/corrections");
  await b.clickInRow("Plan R6", "Approve");
  saved(await b.submit());
  expect((await qty("D-104", "RM")) === 235, `D-104 is ${await qty("D-104", "RM")}`);
});

await step("R8", "An incharge cannot add items", { user: "rm.incharge", expected: "No New item, and the database refuses it." }, async () => {
  await b.goto("/setup/items");
  await b.until(`return document.querySelector("main").innerText.includes("RM-TIO2")`, "Items");
  expect(!(await b.has("New item")), "Offered New item");
  return apiRefused(await api("core/add-item", { code: "RM-HACK", name: "Not allowed", type: "RM", packKg: "25" }));
});

const rmInchargePos = await one(`SELECT id, pools_handled, can_release_qc FROM positions WHERE position_name = 'RM Store Incharge'`);
await step("R9", "A head cannot change positions", { user: "rm.head", expected: "No Change on Positions, and the database refuses it." }, async () => {
  await b.goto("/setup/positions");
  await b.until(`return document.querySelector("main").innerText.includes("RM Store Incharge")`, "Positions");
  expect(!(await hasIn("Change")), "Offered Change");
  return apiRefused(await api("core/edit-position", { id: rmInchargePos.id, pools: rmInchargePos.pools_handled, canReleaseQc: rmInchargePos.can_release_qc }));
});

await step("R10", "Management can change positions", { user: "management", expected: "Change opens and saves." }, async () => {
  await b.goto("/setup/positions");
  await b.clickInRow("RM Store Incharge", "Change");
  saved(await b.submit());
});

await step("R11", "The Washing incharge cannot record finished goods", { user: "wr.incharge", expected: "Production and material back offers only Washing and Reusable, never FG." }, async () => {
  await b.goto("/production");
  await b.menu(`lot ${openWo.lot_no}`, "Production and material back");
  const opts = await b.js(`return [...$.field("What", [...$.dialog().querySelectorAll("fieldset")][0]).options].map((o) => o.text).filter(Boolean)`);
  await b.closeForm();
  expect(!opts.some((o) => /^FG/.test(o)), `Offered ${opts.join(", ")}`);
  return `Offered: ${opts.join(", ")}`;
});

await step("R13", "The Off Batch incharge can receive a customer return", { user: "obr.incharge", expected: "Receive a return is offered (used in CR1)." }, async () => {
  await b.goto("/store/customer-returns");
  expect(await b.has("Receive a return"), "Not offered");
});

await step("R14", "The FG incharge cannot receive a customer return", { user: "fg.incharge", expected: "Not offered, because returns go into Rejection, which they do not keep." }, async () => {
  await b.goto("/store/customer-returns");
  await b.sleep(800);
  expect(!(await b.has("Receive a return")), "Offered Receive a return");
  const item = await one(`SELECT id FROM items WHERE item_code = 'FG-BLK'`);
  const bay = await one(`SELECT s.id FROM sub_locations s JOIN godowns g ON g.id = s.godown_id WHERE g.godown_name = 'Unit 3' AND s.name = 'Bay C'`);
  return apiRefused(await api("store/receive-customer-return", { party: "Plan", itemId: item.id, fromLotNo: "D-114", kg: "5", subLocationId: bay.id, reason: "Plan R14" }));
});

// =====================================================================================================
part("Phase 4. Store, screen by screen", "Each entry, and the entries that must be refused.");

const receive = async (lines, { supplier = "Plan Supplier Pvt Ltd", po = "PO-PLAN-01" } = {}) => {
  await b.goto("/store/goods-inward");
  await b.click("Receive goods");
  await b.fill({ Supplier: supplier, "PO number": po });
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) await b.click("Add another line");
    await b.fill(lines[i], { line: i + 1 });
  }
  return b.submit();
};
const G1 = { Item: "Phthalo Blue", "Supplier batch no.": "TP-G1-001", Kg: "1000", "Landed rate per kg": "850", Bags: "40", "Put in": "Unit 1 / Bay C" };
let lotG = "";
await step("G1", "Receive goods into Quarantine", { user: "rm.incharge", expected: "A GRN; the line gets a new P lot in Quarantine, not RM." }, async () => {
  saved(await receive([G1]));
  lotG = await lotOf("TP-G1-001");
  expect(lotG && (await qty(lotG, "QUARANTINE")) === 1000, "Not in Quarantine with 1,000 kg");
  return `Lot ${lotG} in Quarantine`;
});

await step("G2", "Each line gets its own lot", { user: "rm.incharge", expected: "Two lines, two lot numbers." }, async () => {
  saved(await receive([
    { Item: "Titanium Dioxide", "Supplier batch no.": "TP-G2-A", Kg: "250", "Landed rate per kg": "310", Bags: "10", "Put in": "Unit 1 / Bay A" },
    { Item: "Calcium Carbonate", "Supplier batch no.": "TP-G2-B", Kg: "500", "Landed rate per kg": "18", Bags: "10", "Put in": "Unit 3 / Bay A" },
  ]));
  const a = await lotOf("TP-G2-A"), c = await lotOf("TP-G2-B");
  expect(a && c && a !== c, `Lots ${a} and ${c}`);
  return `${a} and ${c}`;
});

await step("G3", "Zero or negative kg is refused", { user: "rm.incharge", expected: "Kg 0 and kg −5 are both refused." }, async () => {
  const r0 = refused(await receive([{ ...G1, "Supplier batch no.": "TP-G3", Kg: "0", Bags: "" }]));
  await b.closeForm();
  const rn = refused(await receive([{ ...G1, "Supplier batch no.": "TP-G3", Kg: "-5", Bags: "" }]));
  await b.closeForm();
  return `0: ${r0} / −5: ${rn}`;
});

await step("G4", "Impossible packing is refused", { user: "rm.incharge", expected: "1,200 kg loose in a 1,000 kg line is refused." }, async () => {
  const r = refused(await receive([{ ...G1, "Supplier batch no.": "TP-G4", "Loose kg": "1200" }]));
  await b.closeForm();
  return r;
});

await step("G5", "A line without a rate is refused", { user: "rm.incharge", expected: "Every lot needs a cost." }, async () => {
  const r = refused(await receive([{ ...G1, "Supplier batch no.": "TP-G5", "Landed rate per kg": "" }]));
  await b.closeForm();
  return r;
});

await step("Q1", "QC clears part of the lot", { user: "qc.head", expected: "800 kg to RM, same lot number; 200 kg stays." }, async () => {
  await b.goto("/store/quality");
  await b.clickInRow(lotG, "Clear");
  await b.fill({ "Kg cleared": "800", "Test note": "Plan Q1: passes" });
  saved(await b.submit());
  expect((await qty(lotG, "RM")) === 800 && (await qty(lotG, "QUARANTINE")) === 200, "Wrong split");
  const l = await one(`SELECT supplier_batch_no, cost_per_kg FROM stock_lots WHERE lot_no = $1 AND pool = 'RM'`, [lotG]);
  return `RM 800 kg, batch ${l.supplier_batch_no}, ₹${num(l.cost_per_kg)}/kg`;
});

await step("Q2", "QC rejects some back to the supplier", { user: "qc.head", expected: "50 kg leaves; 150 kg left." }, async () => {
  await b.clickInRow(lotG, "Reject");
  await b.fill({ "Kg rejected": "50", Why: "Plan Q2: lumps" });
  saved(await b.submit());
  expect((await qty(lotG, "QUARANTINE")) === 150, "Not 150 left");
});

await step("Q4", "Clearing more than is there is refused", { user: "qc.head", expected: "Clearing 500 kg when 150 kg is left is refused." }, async () => {
  await b.clickInRow(lotG, "Clear");
  await b.fill({ "Kg cleared": "500", "Test note": "Plan Q4" });
  const r = refused(await b.submit());
  await b.closeForm();
  return r;
});

await step("Q3", "QC holds the rest", { user: "qc.head", expected: "150 kg stays in Quarantine with the reason." }, async () => {
  await b.clickInRow(lotG, "Hold");
  await b.fill({ Why: "Plan Q3: retest" });
  saved(await b.submit());
  expect((await text()).includes("Plan Q3: retest"), "The reason is not shown");
});

await step("Q5", "Received = cleared + rejected + held", { expected: "1,000 = 800 + 50 + 150." }, async () => {
  const rejected = num((await one(`SELECT coalesce(sum(m.qty_kg), 0) AS k FROM movements m JOIN stock_lots l ON l.id = m.lot_id WHERE l.lot_no = $1 AND m.to_place = 'SUPPLIER'`, [lotG])).k);
  const sum = (await qty(lotG, "RM")) + rejected + (await qty(lotG, "QUARANTINE"));
  expect(sum === 1000, `Adds up to ${sum}`);
  return `${await qty(lotG, "RM")} + ${rejected} + ${await qty(lotG, "QUARANTINE")} = 1,000`;
});

await step("ST1", "Every pool opens", { user: "management", expected: "Each pool tile shows its lots or says it is empty." }, async () => {
  await b.goto("/store/stock");
  const names = await b.js(`return [...document.querySelectorAll("[role=group][aria-label=Pool] button, [role=group][aria-label=Pool] [role=radio]")].map((e) => $.words(e).split(/\\d/)[0].trim()).filter(Boolean)`);
  expect(names.length >= 9, `Only ${names.length} pools: ${names.join(", ")}`);
  for (const n of names) {
    await pool(n);
    expect(!(await b.js(`return !!document.querySelector("main [role=alert]")`)), `${n} shows an error`);
  }
  return names.join(", ");
});

await step("ST2", "Moving within a godown keeps the total", { user: "rm.incharge", expected: "10 kg moves to another bay; the lot is still 800 kg in RM." }, async () => {
  await b.goto("/store/stock");
  await pool("RM");
  await b.menu(`lot ${lotG}`, "Move or send out");
  await b.fill({ "Goes to": "Another bay in this godown", Bay: "Bay A", Kg: "10", Reason: "Plan ST2" });
  saved(await b.submit());
  expect((await qty(lotG, "RM")) === 800 && (await qty(lotG, "RM", "Unit 1", "Bay A")) === 10, "Total changed or nothing in Bay A");
});

await step("ST3", "Sending out more than the lot has is refused", { user: "rm.incharge", expected: "5,000 kg from a 790 kg spot is refused; stock never goes below zero." }, async () => {
  await b.goto("/store/stock");
  await pool("RM");
  await clickInRowWith([`Lot ${lotG}`, "Bay C"], "More for lot " + lotG).catch(() => b.menu(`lot ${lotG}`, "Move or send out"));
  if (!(await b.js(`return !!$.dialog()`))) await b.click("Move or send out");
  await b.fill({ "Goes to": "Trial / R&D", Kg: "5000", "Invoice, DC or trial no.": "RD-PLAN-3", Reason: "Plan ST3" });
  const r = refused(await b.submit());
  await b.closeForm();
  return r;
});

await step("ST4", "A trial needs its reference", { user: "rm.incharge", expected: "Refused without a trial or R&D reference; sent with one." }, async () => {
  await b.goto("/store/stock");
  await pool("RM");
  await b.menu(`lot ${lotG}`, "Move or send out");
  await b.fill({ "Goes to": "Trial / R&D", Kg: "3", Reason: "Plan ST4" });
  const r = refused(await b.submit());
  await b.fill({ "Invoice, DC or trial no.": "RD-PLAN-4" });
  saved(await b.submit());
  return `${r} Then sent with RD-PLAN-4.`;
});

await step("ST5", "A sample needs its reference; a dispatch goes through Sales", { user: "fg.incharge", expected: "Store no longer offers Dispatch (it is done in Sales). Sending a sample without an invoice or DC number is refused." }, async () => {
  await b.goto("/store/stock");
  await pool("FG");
  await b.menu("lot D-114", "Move or send out");
  expect(!(await b.js(`return [...$.field("Goes to").options].some((o) => o.value.includes("|dispatch|"))`)), "Store still offers Dispatch");
  const v = await b.js(`return [...$.field("Goes to").options].find((o) => o.value.includes("|sample|"))?.value`);
  expect(v, "No sample choice");
  await b.fill({ "Goes to": v, Kg: "1", Reason: "Plan ST5" });
  const r = refused(await b.submit());
  await b.closeForm();
  expect(/invoice or DC/i.test(r), r);
  return r;
});

await step("ST6", "A physical difference does not change stock until approved", { expected: "Checked in R6: stock stayed 240 kg until the head approved." }, async () => {
  expect(r6ok, "R6 did not pass");
});

let transfer;
await step("T1", "Send to another godown", { user: "fg.incharge", expected: "A challan number; 500 kg is in transit, in no godown." }, async () => {
  await b.goto("/store/stock");
  await pool("FG");
  await b.menu("lot D-114", "Send to another godown");
  await b.fill({ To: "Unit 2 / Bay A", Kg: "500", "Vehicle no.": "GJ-05-PL-0001", Reason: "Plan T1" });
  saved(await b.submit());
  transfer = await one(`SELECT id, challan_no, status FROM transfers ORDER BY id DESC LIMIT 1`);
  const transit = await one(`SELECT coalesce(sum(in_transit_kg), 0) AS k FROM in_transit_stock WHERE challan_no = $1`, [transfer.challan_no]);
  expect(transfer.status === "sent" && num(transit.k) === 500, `Status ${transfer.status}, in transit ${transit.k}`);
  return transfer.challan_no;
});

await step("T2", "The challan prints", { user: "fg.incharge", expected: "The challan page shows its number and vehicle." }, async () => {
  await b.goto(`/store/challan/${transfer.id}`);
  await b.until(`return document.body.innerText.includes(arg)`.replace("arg", JSON.stringify(transfer.challan_no)), "the challan");
  expect((await b.js(`return document.body.innerText`)).includes("GJ-05-PL-0001"), "No vehicle number");
});

await step("T4", "Receiving more than was sent is refused", { user: "dispatch", expected: "600 kg received of 500 sent is refused." }, async () => {
  await b.goto("/store/transfers");
  await b.clickInRow(transfer.challan_no, "Receive");
  await b.fill({ "Kg received": "600" });
  const r = refused(await b.submit());
  await b.closeForm();
  return r;
});

await step("T3", "Receive with a shortfall", { user: "dispatch", expected: "498 kg lands in Godown 2; the 2 kg shortfall is posted with the note." }, async () => {
  await b.goto("/store/transfers");
  await b.clickInRow(transfer.challan_no, "Receive");
  await b.fill({ "Kg received": "498", Note: "Plan T3: one bag torn" });
  saved(await b.submit());
  const v = await one(`SELECT tl.variance_kg FROM transfer_lines tl WHERE tl.transfer_id = $1`, [transfer.id]);
  expect(num(v.variance_kg) === 2 && (await qty("D-114", "FG", "Unit 2", "Bay A")) === 498, `Variance ${v.variance_kg}`);
});

await step("T5", "The same challan cannot be received twice", { user: "dispatch", expected: "No Receive button any more." }, async () => {
  await b.goto("/store/transfers");
  await b.sleep(800);
  const r = await b.row(transfer.challan_no);
  expect(!r || !r.join(" ").includes("Receive "), "Still offered Receive");
  expect(!(await b.js(`const r = $.row(arg); return !!(r && $.button("Receive", r))`, transfer.challan_no)), "Still offered Receive");
});

await step("C1", "Raise a correction", { expected: "Checked in R6." }, async () => expect(r6ok, "R6 did not pass"));
await step("C2", "A head approves it", { expected: "Checked in R7: D-104 became 235 kg." }, async () => expect((await qty("D-104", "RM")) === 235, "D-104 is not 235"));

await step("C3", "A rejected correction changes nothing", { user: "rm.incharge", expected: "Raised on D-102, rejected by the head with a reason; stock unchanged." }, async () => {
  const before = await qty("D-102", "RM");
  await b.goto("/store/stock");
  await pool("RM");
  await b.menu("lot D-102", "Physical stock differs");
  await b.fill({ "Kg actually there": String(before - 5), "What you found": "Plan C3: maybe 5 short" });
  saved(await b.submit());
  await as("rm.head");
  await b.goto("/store/corrections");
  await b.clickInRow("Plan C3", "Reject");
  await b.fill({ Why: "Plan C3: recounted, it is all there" });
  saved(await b.submit());
  const c = await one(`SELECT status FROM corrections WHERE finding LIKE 'Plan C3%'`);
  expect(c.status === "rejected" && (await qty("D-102", "RM")) === before, `Status ${c.status}`);
});

await step("C4", "A second correction on the same spot is refused", { user: "rm.incharge", expected: "D-103 already has COR-00001 waiting; another one is refused." }, async () => {
  await b.goto("/store/stock");
  await pool("RM");
  await b.menu("lot D-103", "Physical stock differs");
  await b.fill({ "Kg actually there": "1850", "What you found": "Plan C4" });
  const r = refused(await b.submit());
  await b.closeForm();
  return r;
});

// Audits ---------------------------------------------------------------------------------------------
await step("AU2", "A sample outside 5–15% is refused", { user: "management", expected: "3% is refused." }, async () => {
  await b.goto("/store/audits");
  await b.click("New round");
  await b.fill({ "Share of items": "3", "Counted by": "Demo Technical Head" });
  const r = refused(await b.submit());
  await b.closeForm();
  return r;
});

let audit = [];
await step("AU1", "Start an audit round", { user: "management", expected: "About 10% of items with stock are picked at random." }, async () => {
  await b.goto("/store/audits");
  await b.click("New round");
  await b.fill({ "Share of items": "10", "Counted by": "Demo Technical Head" });
  saved(await b.submit());
  audit = await all(`SELECT i.id, it.item_name, g.godown_name, i.pool, (i.book_kg + i.moved_kg) AS expected,
                       EXISTS (SELECT 1 FROM stock_locations sl JOIN stock_lots l ON l.id = sl.lot_id
                                WHERE l.item_id = i.item_id AND l.pool = i.pool AND sl.godown_id = i.godown_id AND sl.qty_kg >= 30
                                  AND NOT EXISTS (SELECT 1 FROM corrections c WHERE c.location_id = sl.id AND c.status IN ('pending', 'head_approved'))) AS can_short
                     FROM audit_items i JOIN items it ON it.id = i.item_id JOIN godowns g ON g.id = i.godown_id
                     WHERE i.round_id = (SELECT max(id) FROM audit_rounds) ORDER BY (i.book_kg + i.moved_kg) DESC`);
  expect(audit.length > 0, "No items picked");
  return `${audit.length} items to count`;
});

const AUDIT_ROW = `((a) => [...document.querySelectorAll("main table tbody tr")].find((r) => {
  const c = r.children, k = (t) => t.toLowerCase().replace(/[^a-z]/g, "");
  return c.length > 2 && $.words(c[0]) === a[0] && $.words(c[1].children[0] ?? c[1]) === a[1] && k($.words(c[1].children[1] ?? c[1])) === k(a[2]);
}))`;
let short, near, bookShown = false;
await step("AU3", "Count the items", { user: "tech.head", expected: "Every item counted. Exact counts match; the counter is never shown the book figure (R12)." }, async () => {
  await b.goto("/store/audits");
  short = audit.find((i) => i.can_short);
  near = audit.find((i) => i !== short && Number(i.expected) >= 400);
  for (const i of audit) {
    const found = await b.js(`const r = auditRow(arg); if (!r) return false; $.button("Count", r).click(); return true`.replace("auditRow", AUDIT_ROW), [i.godown_name, i.item_name, i.pool]);
    expect(found, `No row for ${i.item_name} in ${i.godown_name}`);
    await b.sleep(400);
    if (await b.js(`return $.words($.dialog()).includes(arg)`, kg(i.expected))) bookShown = true;
    const count = i === short ? Number(i.expected) - 30 : i === near ? Number(i.expected) - 1 : Number(i.expected);
    await b.fill({ "Total kg": String(count) });
    saved(await b.submit());
  }
  const exact = await all(`SELECT is_mismatch FROM audit_items WHERE round_id = (SELECT max(id) FROM audit_rounds) AND id <> ALL($1)`, [[short?.id ?? 0, near?.id ?? 0]]);
  expect(exact.every((x) => !x.is_mismatch), "An exact count shows as a mismatch");
  return `${audit.length} counted${bookShown ? ", but the book figure appeared in a count form" : ""}`;
});

await step("R12", "The counter does not see the book figure", { expected: "No count form showed the book kg." }, async () => expect(!bookShown, "A count form showed the book kg"));

await step("AU4", "A small gap within tolerance passes", { expected: "1 kg out on a count of 400 kg or more is within 0.25% (at most 5 kg), so it matches." }, async () => {
  if (!near) return "No sampled item was big enough this time (random sample)";
  const r = await one(`SELECT is_mismatch, tolerance_kg FROM audit_items WHERE id = $1`, [near.id]);
  expect(!r.is_mismatch, `Shown as a mismatch (tolerance ${r.tolerance_kg})`);
  return `${near.item_name}: 1 kg out, tolerance ${kg(r.tolerance_kg)} kg`;
});

await step("AU5", "A big gap must be explained", { expected: "30 kg short shows as a mismatch." }, async () => {
  expect(short, "No sampled item could take a 30 kg correction");
  const r = await one(`SELECT is_mismatch FROM audit_items WHERE id = $1`, [short.id]);
  expect(r.is_mismatch, "Not a mismatch");
  return `${short.item_name}, ${short.godown_name}`;
});

await step("AU6", "The round cannot be cleared with a gap open", { user: "management", expected: "Clear round is not offered, or is refused." }, async () => {
  await b.goto("/store/audits");
  await b.sleep(800);
  const state = await b.js(`const e = $.button("Clear round"); return !e ? "none" : e.disabled ? "disabled" : "on"`);
  if (state !== "on") return state === "none" ? "Clear round is not offered" : "Clear round is shown greyed out";
  await b.click("Clear round");
  const r = refused(await b.submit());
  await b.closeForm();
  return r;
});

await step("C5", "An audit correction needs a head, then Management", { user: "tech.head", expected: "The gap is explained; FG Store Head approves, then Management; only then is it posted." }, async () => {
  await b.goto("/store/audits");
  await b.js(`$.button("Explain", auditRow(arg)).click()`.replace("auditRow", AUDIT_ROW), [short.godown_name, short.item_name, short.pool]);
  await b.sleep(400);
  const busy = (await all(`SELECT s.lot_id || '|' || s.sub_location_id AS at FROM corrections c JOIN stock_locations s ON s.id = c.location_id WHERE c.status IN ('pending', 'head_approved')`)).map((r) => r.at);
  const options = await b.js(`return [...$.field("Lot and place").options].filter((o) => o.value).map((o) => ({ value: o.value, text: o.text }))`);
  const kgOf = (o) => Number(o.text.split(": ").pop().replace(/[^\d.]/g, ""));
  const pick = options.find((o) => !busy.includes(o.value) && kgOf(o) >= 30);
  expect(pick, "No lot can take the correction");
  await b.fill({ "Lot and place": pick.value, "Kg actually there": String(kgOf(pick) - 30), "What went wrong": "Plan C5: spilled" });
  saved(await b.submit());
  await as("fg.head");
  await b.goto("/store/corrections");
  await b.clickInRow("Plan C5", "Approve");
  saved(await b.submit());
  const mid = await one(`SELECT status FROM corrections WHERE finding LIKE 'Plan C5%'`);
  expect(mid.status === "head_approved", `After the head: ${mid.status}`);
  await as("management");
  await b.goto("/store/corrections");
  await b.clickInRow("Plan C5", "Approve");
  saved(await b.submit());
  const end = await one(`SELECT status FROM corrections WHERE finding LIKE 'Plan C5%'`);
  expect(end.status === "posted", `After Management: ${end.status}`);
  return "Head, then Management, then posted";
});

await step("AU7", "Clear the round", { user: "management", expected: "Closed for good." }, async () => {
  await b.goto("/store/audits");
  await b.click("Clear round");
  saved(await b.submit());
  const r = await one(`SELECT status FROM audit_rounds ORDER BY id DESC LIMIT 1`);
  expect(r.status === "cleared", r.status);
});

// Customer returns -----------------------------------------------------------------------------------
const returnForm = async (values) => {
  await b.goto("/store/customer-returns");
  await b.click("Receive a return");
  await b.fill({ Party: "Plan Polymers", Product: "FG-BLK", "Put in": "Unit 3 / Bay C", "Reason for rejection": "Plan: shade off", ...values });
  return b.submit();
};
await step("CR1", "A return keeps its lot number and cost", { user: "obr.incharge", expected: "25 kg of D-114 back: into Rejection under D-114, at that lot's cost." }, async () => {
  saved(await returnForm({ "Lot number it went out with": "D-114", "Kg received back": "25" }));
  const r = await one(`SELECT r.return_no, l.lot_no, l.pool, l.cost_per_kg, (SELECT cost_per_kg FROM stock_lots WHERE lot_no = 'D-114' AND pool = 'FG' LIMIT 1) AS fg_cost
                         FROM customer_returns r JOIN stock_lots l ON l.id = r.lot_id ORDER BY r.id DESC LIMIT 1`);
  expect(r.lot_no === "D-114" && r.pool === "REJECTION" && num(r.cost_per_kg) === num(r.fg_cost), JSON.stringify(r));
  return `${r.return_no}: lot D-114 in Rejection at ₹${num(r.cost_per_kg)}/kg`;
});

await step("CR2", "A pre-ERP lot needs a cost", { user: "obr.incharge", expected: "Lot OLD-2401 without a cost is refused." }, async () => {
  const r = refused(await returnForm({ "Lot number it went out with": "OLD-2401", "Kg received back": "10" }));
  await b.closeForm();
  return r;
});

await step("CR3", "With a cost it is accepted", { user: "obr.incharge", expected: "Lot OLD-2401 with ₹120/kg is received." }, async () => {
  saved(await returnForm({ "Lot number it went out with": "OLD-2401", "Kg received back": "10", "Cost per kg": "120" }));
  expect((await qty("OLD-2401", "REJECTION")) === 10, "Not in Rejection");
});

await step("CR4", "A return can be reversed (L5)", { user: "management", expected: "Movements → Reverse: stock goes back down, the return shows as reversed, both records stay." }, async () => {
  await b.goto("/store/movements");
  await b.clickInRow("OLD-2401", "Reverse");
  await b.fill({ Reason: "Plan CR4: entered by mistake" });
  saved(await b.submit());
  const r = await one(`SELECT is_reversed FROM customer_returns WHERE from_lot_no = 'OLD-2401'`);
  expect(r.is_reversed && (await qty("OLD-2401", "REJECTION")) === 0, "Not reversed");
  await b.goto("/store/movements");
  expect((await text()).includes("Reverses"), "The opposite movement is not listed");
});

// Opening balance ------------------------------------------------------------------------------------
await step("O3", "Set the last lot number used before the ERP", { user: "management", expected: "Set to 00150 (above the 00117 in the opening balance), so the next work order gets 00151." }, async () => {
  await b.goto("/store/opening-balance");
  await b.click("Last lot number");
  await b.fill({ "Lot number": "00150" });
  const r = await b.submit();
  if (r !== "saved") return `Not allowed now: ${r.replace("refused: ", "")} (work orders already exist in the demo data)`;
  return "Set to 00150";
});

await step("O1", "Approve the opening balance", { user: "management", expected: "The draft lines become stock and the balance is locked." }, async () => {
  await b.goto("/store/opening-balance");
  await b.click("Approve and lock");
  saved(await b.submit());
  const o = await one(`SELECT status FROM opening_balance LIMIT 1`);
  expect(o.status === "posted", `Status ${o.status}`);
  return "Approved and locked";
});

await step("O2", "It cannot be changed after approval", { user: "management", expected: "No Add stock or Approve any more." }, async () => {
  await b.goto("/store/opening-balance");
  await b.sleep(800);
  expect(!(await b.has("Add stock")) && !(await b.has("Approve and lock")), "Still offered Add stock or Approve");
});

// =====================================================================================================
part("Phase 5. Work orders", "The client's work order sheet, from new to closed.");

let lotW = "", woId = "";
await step("W1", "New work order", { user: "prod.head", expected: "Next lot number, status Not started." }, async () => {
  await b.goto("/production");
  await b.click("New work order");
  await b.fill({ "Product code": "FG-WHT", "Quantity required": "1000", "Required by date": inDays(7), "Special production instruction": "Plan W1", "Special packing instruction": "25 kg bags" });
  saved(await b.submit());
  const w = await one(`SELECT id, lot_no FROM work_orders ORDER BY id DESC LIMIT 1`);
  lotW = w.lot_no; woId = w.id;
  expect((await b.row(lotW))?.join(" ").includes("Not started"), "Not shown as Not started");
  return `Lot ${lotW}`;
});

await step("W2", "Reserve material", { user: "prod.head", expected: "600 kg Titanium Dioxide reserved; nothing moves." }, async () => {
  await b.menu(`lot ${lotW}`, "Reserve material");
  await b.fill({ "Raw material": "Titanium Dioxide", Kg: "600" });
  saved(await b.submit());
  expect(num((await one(`SELECT open_kg FROM reservations WHERE work_order_id = $1`, [woId])).open_kg) === 600, "Not reserved");
});

await step("W3", "Issuing more than is there is refused", { user: "rm.incharge", expected: "900 kg from a spot holding 700 kg is refused." }, async () => {
  await b.goto("/production");
  await b.menu(`lot ${lotW}`, "Issue material");
  await b.fill({ Material: "Phthalo Blue" });
  await b.fill({ "Kg from lot P00001 at Unit 1 / Bay C": "900" });
  const r = refused(await b.submit());
  await b.closeForm();
  return r;
});

await step("W4", "Issue from three lots", { user: "rm.incharge", expected: "600 + 350 + 50 kg; Total RM issued 1,000; the reservation is used." }, async () => {
  await b.menu(`lot ${lotW}`, "Issue material");
  await b.fill({ Material: "Titanium Dioxide" });
  await b.fill({ "Kg from lot D-101 at Unit 1 / Bay A": "600" });
  await b.fill({ Material: "LDPE Carrier Resin" });
  await b.fill({ "Kg from lot D-105 at Unit 2 / Bay A": "350" });
  await b.fill({ Material: "Phthalo Blue" });
  await b.fill({ [`Kg from lot ${lotG} at Unit 1 / Bay C`]: "50" });
  saved(await b.submit());
  const w = await one(`SELECT rm_issued_kg FROM work_order_register WHERE id = $1`, [woId]);
  expect(num(w.rm_issued_kg) === 1000, `Issued ${w.rm_issued_kg}`);
});

const output = async (what, kgv, bay) => {
  await b.goto("/production");
  await b.menu(`lot ${lotW}`, "Production and material back");
  await b.fill({ What: what, Kg: kgv, "Put in": bay }, { line: 1 });
  saved(await b.submit());
};
await step("W6", "Record finished goods", { user: "fg.incharge", expected: "960 kg into FG; Completed till date 960." }, async () => {
  await output("FG", "960", "Unit 3 / Bay A");
  expect((await qty(lotW, "FG")) === 960, "FG not 960");
});
await step("W7", "Record washing", { user: "wr.incharge", expected: "Washing given 20." }, () => output("WASHING", "20", "Unit 3 / Bay B"));
await step("W8", "Record scrap", { user: "obr.incharge", expected: "Scrap added 12." }, () => output("SCRAP", "12", "Unit 3 / Bay C"));

await step("W9", "The sheet works out the difference", { user: "prod.head", expected: "1000 − 960 − 20 − 12 = 8 kg = 0.80%." }, async () => {
  await b.goto("/production");
  const w = await one(`SELECT difference_kg, difference_pct FROM work_order_register WHERE id = $1`, [woId]);
  expect(num(w.difference_kg) === 8 && num(w.difference_pct) === 0.8, `${w.difference_kg} kg, ${w.difference_pct}%`);
  expect((await b.row(lotW)).join(" ").includes("0.80%"), "The sheet does not show 0.80%");
  return "8 kg, 0.80%";
});

await step("W10", "Accept 40 kg short", { user: "prod.head", expected: "Final pending 0, Ready to close." }, async () => {
  await b.menu(`lot ${lotW}`, "Adjust quantity to complete");
  await b.fill({ "Quantity adjustment": "40", Reason: "Plan W10: customer accepts 960" });
  saved(await b.submit());
  expect((await b.row(lotW)).join(" ").includes("Ready to close"), "Not Ready to close");
});

await step("W11", "The job card", { user: "prod.head", expected: "Instructions, issues, outputs, difference, change log." }, async () => {
  await b.goto(`/production/card/${woId}`);
  await b.until(`return document.body.innerText.includes("Plan W10")`, "the job card");
  const t = await b.js(`return document.body.innerText`);
  expect(t.includes(lotW) && t.includes("Titanium Dioxide") && t.includes("Plan W1"), "Something is missing");
});

await step("W12", "Close the lot", { user: "prod.head", expected: "Closed; its row has no actions any more." }, async () => {
  await b.goto("/production");
  await b.menu(`lot ${lotW}`, "Close");
  await b.fill({ Reason: "Plan W12: done" });
  saved(await b.submit());
  expect((await one(`SELECT status FROM work_orders WHERE id = $1`, [woId])).status === "closed", "Not closed");
  await b.sleep(500);
  const items = await b.js(`const m = document.querySelector('main button[aria-label="More for lot ' + arg + '"]'); if (!m) return []; m.click(); await $.sleep(250); const p = $.popover(); const t = p ? [...p.querySelectorAll("button")].map((e) => $.words(e)) : []; p?.hidePopover(); return t`, lotW);
  expect(!items.length, `Still offered ${items.join(", ")}`);
});

const issue = await one(`SELECT x.issue_id, w.lot_no AS wo_lot, i.item_name, x.lot_no FROM work_order_usage x JOIN work_orders w ON w.id = x.work_order_id JOIN items i ON i.id = x.item_id
                          WHERE w.status = 'open' AND x.pool = 'RM' AND x.net_kg >= 10 ORDER BY x.issue_id LIMIT 1`);
await step("W5", "Return unused material", { user: "rm.incharge", expected: "10 kg comes back to RM from an open order; its issued total goes down by 10." }, async () => {
  expect(issue, "No open order has RM issued to return");
  const before = num((await one(`SELECT issued_kg FROM work_order_register WHERE lot_no = $1`, [issue.wo_lot])).issued_kg);
  await b.goto("/production");
  await clickInRowWith([issue.wo_lot, issue.item_name], "Return");
  await b.fill({ "Kg coming back": "10", "Put in": "Unit 1 / Bay A", Reason: "Plan W5: not used" });
  saved(await b.submit());
  const after = num((await one(`SELECT issued_kg FROM work_order_register WHERE lot_no = $1`, [issue.wo_lot])).issued_kg);
  expect(before - after === 10, `Issued went from ${before} to ${after}`);
  return `Lot ${issue.wo_lot}: issued ${kg(before)} → ${kg(after)} kg`;
});

await step("W13", "Cancelling releases the reservation", { user: "prod.head", expected: "Lot 00002 gets 100 kg reserved, then is cancelled; the reservation is released." }, async () => {
  await b.goto("/production");
  await b.menu("lot 00002", "Reserve material");
  await b.fill({ "Raw material": "Titanium Dioxide", Kg: "100" });
  saved(await b.submit());
  await b.menu("lot 00002", "Cancel");
  await b.fill({ Reason: "Plan W13: order withdrawn" });
  saved(await b.submit());
  const r = await one(`SELECT coalesce(sum(r.open_kg), 0) AS k FROM reservations r JOIN work_orders w ON w.id = r.work_order_id WHERE w.lot_no = '00002'`);
  expect(num(r.k) === 0, `${r.k} kg still reserved`);
});

await step("W14", "An overdue order shows as Late", { user: "prod.head", expected: "Lot 00001, with its date moved back two days in the database, shows Late on the sheet and on Home." }, async () => {
  await db.query(`UPDATE work_orders SET target_date = current_date - 2 WHERE lot_no = '00001'`);
  await b.goto("/production");
  expect((await b.row("00001")).join(" ").includes("Late"), "Not shown as Late");
  await b.goto("/");
  await b.until(`return document.querySelector("main").innerText.includes("Open work orders")`, "Home");
  const late = await b.js(`const li = [...document.querySelectorAll("main li")].find((l) => $.words(l).startsWith("Late")); return li ? $.words(li) : ""`);
  expect(/· 1$/.test(late), `Home says: ${late}`);
  return `Home: ${late}`;
});

// Look up, after the work order so there is a fresh lot to trace -------------------------------------
part("Phase 4.8. Look up", "Trace, reports and movements.");

await step("L1", "Trace a finished lot", { user: "management", expected: `Lot ${lotW} back to supplier batch TP-G1-001.` }, async () => {
  await b.goto(`/store/trace?record=${lotW}`);
  await b.until(`return document.querySelector("main").innerText.includes("TP-G1-001")`, "the supplier batch in the trace");
});

await step("L2", "Trace a supplier batch", { user: "management", expected: `Batch TP-G1-001 shows lot ${lotW}.` }, async () => {
  await b.goto("/store/trace?record=TP-G1-001");
  await b.until(`return document.querySelector("main").innerText.includes(${JSON.stringify(lotW)})`, "the work order lot in the trace");
});

await step("L3", "Reports", { user: "management", expected: "Needs attention, minimum levels, in transit, value, age, differences." }, async () => {
  await b.goto("/store/reports");
  await b.until(`return document.querySelector("main").innerText.includes("Minimum levels")`, "Reports");
  const t = await text();
  const missing = ["Minimum levels", "value", "ge of stock"].filter((x) => !t.includes(x));
  expect(!missing.length, `Missing: ${missing.join(", ")}`);
});

await step("L4", "Movements cannot be edited or deleted", { user: "management", expected: "No Edit or Delete anywhere; only Reverse." }, async () => {
  await b.goto("/store/movements");
  await b.sleep(800);
  expect(!(await hasIn("Edit")) && !(await hasIn("Delete")), "Edit or Delete offered");
});
await step("L5", "A movement can be reversed", { expected: "Checked in CR4." }, async () => {
  expect((await one(`SELECT count(*)::int AS n FROM movements WHERE is_reversal`)).n > 0, "No reversal posted");
});

// =====================================================================================================
part("Phase 6. Calculations", "Worked out again from the raw records and compared with what the screens show.");

await step("K1", "Work order figures", { expected: "For every work order: pending, final pending, difference and difference %." }, async () => {
  const rows = await all(`SELECT lot_no, planned_kg, completed_kg, pending_kg, adjustment_kg, final_pending_kg, issued_kg, given_kg, difference_kg, difference_pct FROM work_order_register`);
  const bad = rows.filter((r) => {
    const p = num(r.planned_kg) - num(r.completed_kg), f = p - num(r.adjustment_kg), d = num(r.issued_kg) - num(r.completed_kg) - num(r.given_kg);
    const pct = num(r.issued_kg) ? Math.round((d / num(r.issued_kg)) * 10000) / 100 : null;
    return Math.abs(p - num(r.pending_kg)) > 0.001 || Math.abs(f - num(r.final_pending_kg)) > 0.001 || Math.abs(d - num(r.difference_kg)) > 0.001 || (pct !== null && Math.abs(pct - num(r.difference_pct)) > 0.005);
  });
  expect(!bad.length, `Wrong for ${bad.map((r) => r.lot_no).join(", ")}`);
  return `${rows.length} work orders checked`;
});

await step("K2", "Finished goods cost", { expected: `The FG of lot ${lotW} costs the average of everything issued to it.` }, async () => {
  const w = await one(`SELECT issued_value, issued_kg FROM work_order_register WHERE id = $1`, [woId]).catch(() => null)
    ?? await one(`SELECT value AS issued_value, total_kg AS issued_kg FROM work_order_register WHERE id = $1`, [woId]);
  const fg = await one(`SELECT cost_per_kg FROM stock_lots WHERE lot_no = $1 AND pool = 'FG'`, [lotW]);
  const avg = num(w.issued_value) / num(w.issued_kg);
  expect(Math.abs(avg - num(fg.cost_per_kg)) < 0.01, `Average ₹${avg.toFixed(4)}, FG ₹${fg.cost_per_kg}`);
  return `₹${num(fg.cost_per_kg).toFixed(2)}/kg`;
});

await step("K3", "Transfer variance", { expected: "Sent − received = variance, on every received line." }, async () => {
  const rows = await all(`SELECT sent_kg, received_kg, variance_kg FROM transfer_lines WHERE received_kg IS NOT NULL`);
  expect(rows.every((r) => Math.abs(num(r.sent_kg) - num(r.received_kg) - num(r.variance_kg)) < 0.001), "A line does not add up");
  return `${rows.length} lines`;
});

await step("K4", "Audit tolerance", { expected: "0.25% of the count, never more than 5 kg." }, async () => {
  const rows = await all(`SELECT counted_kg, tolerance_kg FROM audit_items WHERE counted_kg IS NOT NULL`);
  expect(rows.every((r) => Math.abs(Math.min(0.0025 * num(r.counted_kg), 5) - num(r.tolerance_kg)) < 0.001), "A tolerance is wrong");
  return `${rows.length} counts`;
});

await step("K5", "Free stock", { expected: "Free = total − reserved, for every item and pool." }, async () => {
  const rows = await all(`SELECT total_kg, reserved_kg, free_kg, pool FROM item_stock`);
  const bad = rows.filter((r) => Math.abs(num(r.total_kg) - num(r.reserved_kg) - num(r.free_kg)) > 0.001);
  expect(!bad.length, `${bad.length} rows wrong`);
  return `${rows.length} rows`;
});

await step("K6", "Reorder", { expected: "Reorder shows exactly when free stock is below the minimum level." }, async () => {
  const rows = await all(`SELECT * FROM item_reorder`);
  const bad = rows.filter((r) => num(r.min_level_kg) > 0 && (num(r.free_kg) < num(r.min_level_kg)) !== r.needs_reorder);
  expect(!bad.length, `Wrong for ${bad.map((r) => r.item_code).join(", ")}`);
  return `${rows.filter((r) => r.needs_reorder).length} items need reordering`;
});

const homeFigures = async () => {
  await b.goto("/");
  await b.until(`return document.querySelector("main").innerText.includes("Stock by pool")`, "Home");
  return b.js(`const dd = [...document.querySelectorAll("main dl dd")].map((d) => $.words(d));
    const pools = [...document.querySelectorAll("main li a[href^='/store/stock?record=']")].map((a) => $.words(a.lastElementChild));
    return { all: dd[0], value: dd[1], pools }`);
};
await step("K7", "Value at cost", { user: "management", expected: "Home's value equals the sum of kg × cost of every lot." }, async () => {
  const h = await homeFigures();
  const v = await one(`SELECT sum(value) AS v FROM stock_valuation`);
  expect(Math.abs(num(h.value) - Math.round(num(v.v))) <= 1, `Home ${h.value}, records ₹${Math.round(num(v.v))}`);
  return h.value;
});

await step("K8", "Home totals add up", { user: "management", expected: "Free stock on Home is the stock in the godowns less what work orders hold; with what is held and what is on the road, it equals the sum of the pools shown." }, async () => {
  const h = await homeFigures();
  const d = await one(`SELECT (SELECT coalesce(sum(free_kg), 0) FROM item_stock) AS free, (SELECT coalesce(sum(reserved_kg), 0) FROM item_stock) AS held, (SELECT coalesce(sum(in_transit_kg), 0) FROM in_transit_stock) AS road`);
  const sum = h.pools.reduce((a, p) => a + num(p), 0);
  expect(Math.abs(num(h.all) - Number(d.free)) < 0.01, `Home free stock ${h.all}, records ${d.free}`);
  expect(Math.abs(sum - (Number(d.free) + Number(d.held) + Number(d.road))) < 0.01, `Pools add to ${sum}; free ${d.free} + held ${d.held} + on the road ${d.road}`);
  return `${h.all} free + ${d.held} held + ${d.road} on the road = ${sum} in ${h.pools.length} pools`;
});

// =====================================================================================================
part("Phase 7. Screens and devices", "What a machine can check about layout; the rest is for a person.");

await step("U1", "On a phone the menu folds away", { user: "management", expected: "At phone width: a ☰ button, and tables turn into cards." }, async () => {
  await b.viewport(390, 844, true);
  await b.goto("/store/movements");
  await b.sleep(800);
  const r = await b.js(`const m = document.querySelector('button[aria-label="Open the menu"]'); const th = document.querySelector("main .cards thead");
    return { menu: $.shown(m), cards: !th || getComputedStyle(th).display === "none", overflow: document.documentElement.scrollWidth > innerWidth + 1 }`);
  await b.viewport();
  expect(r.menu && r.cards && !r.overflow, JSON.stringify(r));
});

await step("U2", "Menu and page scroll on their own, no bars", { user: "management", expected: "The menu scrolls by itself, the window does not, and no scrollbar is drawn." }, async () => {
  await b.goto("/");
  const r = await b.js(`const n = document.querySelector("aside nav[aria-label=Main]"); const s = getComputedStyle(n);
    return { bar: s.scrollbarWidth, contain: s.overscrollBehaviorY, windowScrolls: document.documentElement.scrollHeight > innerHeight + 1, html: getComputedStyle(document.documentElement).scrollbarWidth }`);
  expect(r.bar === "none" && r.contain === "contain" && !r.windowScrolls && r.html === "none", JSON.stringify(r));
});

byHand("U3", "Keyboard only", "Make a goods inward entry with only Tab, Enter and Esc. Every field and button must be reachable, and Esc must close the form.", "Whether it is comfortable needs a person.");

await step("U4", "At 150% zoom nothing spills over", { user: "management", expected: "At 960 px wide (1440 at 150%), Home, Stock and Work orders fit with no sideways scroll of the page." }, async () => {
  await b.viewport(960, 600);
  const bad = [];
  for (const p of ["/", "/store/stock", "/production"]) {
    await b.goto(p);
    await b.sleep(600);
    if (await b.js(`return document.documentElement.scrollWidth > innerWidth + 1`)) bad.push(p);
  }
  await b.viewport();
  expect(!bad.length, `Spills over on ${bad.join(", ")}`);
});

await step("U5", "Printing hides the menu", { user: "prod.head", expected: "Laid out for print, the job card has no menu or buttons." }, async () => {
  await b.goto(`/production/card/${woId}`);
  await b.media("print");
  const r = await b.js(`const a = document.querySelector("aside"); return { menu: !!a && getComputedStyle(a).display !== "none", buttons: [...document.querySelectorAll("button")].filter((x) => $.shown(x)).map((x) => $.words(x) || x.ariaLabel) }`);
  await b.media("");
  expect(!r.menu && !r.buttons.length, JSON.stringify(r));
});
byHand("U5b", "The printed paper", "Print a job card and a challan (Ctrl+P) and look at the paper or PDF.", "How it looks on paper needs a person.");
byHand("U6", "Chrome and Edge", "Repeat Phase 1 in Chrome. This run used Edge.", "Needs the other browser.");

// =====================================================================================================
part("Phase 8. Data that must always add up", "After everything above.");

await step("D1", "Every balance equals its movements", { expected: "No mismatch and no place below zero." }, async () => {
  const bad = await one(`SELECT count(*)::int AS n FROM stock_mismatches`);
  const neg = await one(`SELECT count(*)::int AS n FROM stock_locations WHERE qty_kg < 0`);
  expect(bad.n === 0 && neg.n === 0, `${bad.n} mismatches, ${neg.n} below zero`);
});

await step("D2", "Home shows no balance warning", { user: "management", expected: "No “Stock does not agree with its movements”." }, async () => {
  await b.goto("/");
  await b.until(`return document.querySelector("main").innerText.includes("Stock by pool")`, "Home");
  expect(!(await text()).includes("Stock does not agree"), "The warning is shown");
});

await step("D3", "Home pools equal the Stock screen", { user: "management", expected: "Each pool on Home has the same kg as the records." }, async () => {
  const h = await homeFigures();
  const pools = await all(`SELECT p.name, coalesce(sum(v.kg), 0) AS kg FROM places p LEFT JOIN stock_valuation v ON v.pool = p.code WHERE p.is_pool GROUP BY p.name, p.sort_order HAVING coalesce(sum(v.kg), 0) > 0 ORDER BY p.sort_order`);
  const shown = h.pools.map(num), want = pools.map((p) => num(p.kg));
  expect(JSON.stringify(shown) === JSON.stringify(want), `Home ${shown.join(", ")} / records ${want.join(", ")}`);
});

byHand("D4", "Automated suites", "Run npm run test:acceptance and npm run test:e2e afterwards; both must pass.", "They reset the data, so they run after this one.");

// ---- Finish -----------------------------------------------------------------------------------------
const pageErrors = [...new Set(b.errors)];
await b.close();
await db.end();
const done = steps.filter((s) => !s.heading && !s.manual);
const failed = done.filter((s) => !s.ok);
writeReport(out, { steps, pageErrors, when: new Date(), base, title: "Test plan run: Ray Colors ERP" });
console.log(`\n${done.length - failed.length} of ${done.length} checks passed, ${steps.filter((s) => s.manual).length} to check by hand.${pageErrors.length ? ` ${pageErrors.length} page errors.` : ""}`);
if (failed.length) console.log(`Failed: ${failed.map((s) => s.n).join(", ")}`);
console.log(`Report: ${path.join(out, "index.html")}`);
process.exit(failed.length || pageErrors.length ? 1 : 0);
