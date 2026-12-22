// The Lab from end to end, on the screens: goods come in, the Lab tests them, Store clears them; a lot is made,
// tested batch by batch, fails, is retested, and only then may Dispatch load it.
//
//   npm run test:lab        needs the app running (npm run dev). It loads fresh sample data first.
//   node tests/e2e/lab.mjs --shots <folder>    also saves a picture of each main screen
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { openBrowser } from "./browser.mjs";

const root = path.resolve(import.meta.dirname, "../..");
process.loadEnvFile(path.join(root, ".env"));
const base = process.env.E2E_URL ?? "http://127.0.0.1:3000";
const password = process.env.DEMO_PASSWORD;
const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : undefined;
if (!(await fetch(base + "/sign-in").then((r) => r.ok, () => false))) { console.error(`The app is not answering at ${base}. Start it with: npm run dev`); process.exit(2); }
execFileSync(process.execPath, [path.join(root, "packages/db/scripts/demo.mjs")], { stdio: "ignore" });
const pg = createRequire(path.join(root, "packages/db/package.json"))("pg");
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL_OWNER, max: 2 });
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];

const started = Date.now();
let passed = 0;
const failures = [];
const expect = (ok, message) => { if (!ok) throw new Error(message); };
const b = await openBrowser({ base });
let who = "";
const as = async (username) => {
  if (who === username) return;
  if (who) await b.signOut();
  who = "";
  const r = await b.signIn(username, password);
  expect(r === "in", `${username} could not sign in (${r})`);
  who = username;
};
const shot = (name) => shots && b.shot(path.join(shots, `${name}.png`));
const step = async (title, user, run) => {
  try {
    await as(user);
    const detail = await run();
    passed++;
    console.log(`  PASS  ${title}${detail ? `: ${detail}` : ""}`);
  } catch (e) {
    failures.push(title);
    console.log(`  FAIL  ${title}\n        ${e.message}`);
    await b.closeForm().catch(() => {});
  }
};
const says = async (text, selector = "main") => { const t = await b.text(selector); expect(t.includes(text), `"${text}" is not on the page. It says: ${t.slice(0, 500)}`); };
const silent = async (text) => { const t = await b.text(); expect(!t.includes(text), `"${text}" should not be on the page`); };
const save = async () => { const r = await b.submit(); expect(r === "saved", r); };
const rowOf = async (text) => (await b.row(text))?.join(" | ");
const last = (where = "true") => one(`SELECT * FROM lab_request_list WHERE ${where} ORDER BY id DESC LIMIT 1`);
const openRequest = (no) => b.goto(`/lab/requests?record=${no}`);
/** Gives the whole request out, does every test as the operator, gives the final readings and locks. */
async function report(no, readings) {
  await as("lab.incharge");
  await openRequest(no);
  await b.click("Allocate");
  await save();
  await b.click("Final readings");
  await b.fill(readings);
  await save();
  await b.click("Lock");
  await save();
}
let lab;   // the request being followed
const green = await one("SELECT id FROM items WHERE item_code = 'FG-GRN'");

// ---------------------------------------------------------------- Store → Lab → Store
await step("Goods received ask for their own QC", "rm.incharge", async () => {
  await b.goto("/store/goods-inward");
  await b.click("Receive goods");
  await b.fill({ Supplier: "Alpha Pigments", "PO number": "PO-LAB-1" });
  await b.fill({ Item: "Phthalo Green", Kg: "500", "Supplier batch": "PG-900", "Landed rate": "700" }, { line: 1 });
  await save();
  lab = await last("supplier = 'Alpha Pigments'");
  expect(lab?.status === "received" && lab.tests === 2, `The request is ${JSON.stringify(lab)}`);
  return `${lab.request_no}, 2 tests`;
});
await step("Quality shows it is with the Lab, and offers no Clear", "tech.head", async () => {
  await b.goto("/store/quality");
  const row = await rowOf("PG-900");
  expect(row?.includes(lab.request_no) && !/\bClear\b/.test(row), `The row says: ${row}`);
});
await step("The Lab Incharge sees it on Home and allocates it", "lab.incharge", async () => {
  await b.goto("/");
  await says(`Allocate ${lab.request_no}`);
  await openRequest(lab.request_no);
  await shot("lab-request");
  await b.click("Allocate");
  await save();
  await says("Demo Lab Operator");
  await says("Allocated");
});
await step("The operator starts and finishes the tests", "lab.operator", async () => {
  await b.goto("/lab/my-tests");
  await shot("lab-my-tests");
  // The sample from the demo data comes first; ours are the last two in the queue.
  const mine = () => b.js(`return [...document.querySelectorAll("main ol > li")].filter((l) => l.innerText.includes(arg)).length`, lab.request_no);
  expect((await mine()) === 2, `Expected 2 tests of ${lab.request_no}, got ${await mine()}`);
  for (const value of ["0.3", "99.5"]) {
    await b.js(`$.button("Start", [...document.querySelectorAll("main ol > li")].find((l) => l.innerText.includes(arg))).click()`, lab.request_no);
    await b.js(`for (let i = 0; i < 200 && !$.button("Done", document.querySelector("main ol")); i++) await $.sleep(40); $.button("Done", document.querySelector("main ol")).click()`);
    await b.fill({ Reading: value });
    await save();
  }
  expect((await mine()) === 0, "The tests are still waiting");
  await says("99.5 %");
});
await step("Purchase sees where it stands, but not the readings", "purchase", async () => {
  await openRequest(lab.request_no);
  await says("To review");
  await silent("99.5");
});
await step("The Lab Incharge confirms the readings and locks", "lab.incharge", async () => {
  await openRequest(lab.request_no);
  await b.click("Final readings");
  await save();
  await b.click("Lock");
  await says("Every reading is within its limits", "dialog[open]");
  await save();
  await says("Passed");
});
await step("Purchase now sees the result", "purchase", async () => { await openRequest(lab.request_no); await says("99.5 %"); });
await step("The Technical Head clears it into RM", "tech.head", async () => {
  await b.goto("/store/quality");
  await b.clickInRow("PG-900", "Clear");
  await save();
  const { kg } = await one("SELECT sum(qty_kg) AS kg FROM stock_position WHERE supplier_batch_no = 'PG-900' AND pool = 'RM'");
  expect(kg === "500.000", `${kg} kg in RM`);
  return "500 kg";
});

// ------------------------------------------------------------- Work orders → Lab → Sales
const wo = await one("SELECT id, lot_no FROM work_orders WHERE product_id = $1 ORDER BY id LIMIT 1", [green.id]);
await step("Work orders shows that Final QC failed, and links to it", "prod.head", async () => {
  await b.goto("/production/work-orders");
  const row = await rowOf(wo.lot_no);
  expect(row?.includes("Failed"), `The row says: ${row}`);
  await b.goto(`/lab/requests?record=${wo.lot_no}`);
  await says(`Requests of lot ${wo.lot_no}`);
});
const bad = await last("status = 'failed'");
await step("A failed report offers no print, to anyone", "management", async () => {
  await openRequest(bad.request_no);
  expect(!(await b.has("QC report")), "It offers the report");
  await b.goto(`/lab/report/${bad.id}`);
  await says("There is no report to print", "body");
});
await step("Production asks for a retest", "production", async () => {
  await b.goto("/");
  await says(`${bad.request_no} failed`);
  await openRequest(bad.request_no);
  expect(!(await b.has("Release on deviation")), "Production may release");
  await b.click("Retest");
  await b.fill({ "What was corrected": "0.2% green added and blended again" });
  await save();
  lab = await last();
  expect(lab.retest_of_no === bad.request_no && lab.tests === 4, "The retest is not linked");
  return lab.request_no;
});
await step("The retest passes, with the last results shown beside each reading", "lab.incharge", async () => {
  await openRequest(lab.request_no);
  await b.click("Final readings");
  await says("Last results: 94.5, 100.6, 99.1", "dialog[open]");
  await b.closeForm();
  await report(lab.request_no, { "Melt flow index": "12.1", "Colour strength": "99.8", "Shade on film": "Pass", "Filter pressure": "0.8" });
  expect((await last(`id = ${lab.id}`)).status === "passed", "Not passed");
});
await step("The QC report prints the values, lot and batch", "sales", async () => {
  await b.goto(`/lab/report/${lab.id}`);
  for (const t of ["Quality Control Report", "Green Masterbatch G-20", `${wo.lot_no}/02`, "12.1", "99.8", "100 ± 3", "ASTM D1238", "Demo Lab Incharge"]) await says(t, "body");
  await shot("lab-report");
});
await step("Work orders now says Passed", "prod.head", async () => {
  await b.goto("/production/work-orders");
  expect((await rowOf(wo.lot_no))?.includes("Passed"), "It does not say Passed");
});

// ------------------------------------------------------------------ corrections and setting up
await step("A typing mistake is corrected, and both readings stay", "tech.head", async () => {
  await openRequest(lab.request_no);
  await b.menu("Melt flow index", "Correct the reading");
  await b.fill({ "Right reading": "12.7", "What went wrong": "Read from the wrong line" });
  await save();
  for (const t of ["Revision 1", "12.1", "12.7", "Read from the wrong line"]) await says(t);
  await shot("lab-correction");
});
await step("Production asks for QC of a lot from the New entry menu", "production", async () => {
  await b.goto("/");
  await b.click("New entry");
  await b.click("Ask for Production QC");
  await b.js(`for (let i = 0; i < 200 && !$.dialog()?.querySelector("form"); i++) await $.sleep(40)`);
  await b.fill({ Stage: "in_process", "Quantity": "25" });
  await save();
  const r = await last();
  expect(r.stage === "in_process" && r.raised_by_name === "Demo Production", JSON.stringify(r));
});
await step("The queue can be put in another order", "lab.incharge", async () => {
  const r = await last();
  await openRequest(r.request_no);
  await b.click("Allocate");
  await save();
  await b.goto("/lab/queue");
  const first = () => b.js(`return $.words(document.querySelector("main tbody tr td:nth-child(2)"))`);
  const was = await first();
  await b.js(`document.querySelector("main tbody tr:nth-child(2) button[aria-label$=' up']").click()`);
  await b.js(`for (let i = 0; i < 100 && $.words(document.querySelector("main tbody tr td:nth-child(2)")) === arg; i++) await $.sleep(40)`, was);
  expect((await first()) !== was, `${was} is still first`);
  await shot("lab-queue");
});
await step("The office adds a test and puts it on a product", "kd.office", async () => {
  await b.goto("/lab/tests");
  await b.click("New test");
  await b.fill({ "Test or machine": "Weathering", "Minutes for one test": "600", "Minutes to clean": "0" });
  await save();
  await b.goto("/lab/qc-parameters?record=FG-GRN");
  await b.click("Add a test");
  await b.fill({ Test: "Weathering", Type: "min", Value: "500" });
  await save();
  await says("Min 500");
  await shot("lab-parameters");
});
await step("An operator cannot open the lab's desk work", "lab.operator", async () => {
  await b.goto("/lab/tests");
  expect(!(await b.has("New test")), "The operator may add tests");
  await b.goto("/lab/requests");
  expect(!(await b.has("Production QC")), "The operator may ask for QC");
});
await step("On a phone the operator's tests fit", "lab.operator", async () => {
  await b.viewport(390, 844, true);
  await b.goto("/lab/my-tests");
  const over = await b.js("return document.documentElement.scrollWidth - innerWidth");
  await shot("lab-phone");
  await b.viewport(1440, 900);
  expect(over <= 0, `${over} px too wide`);
});
await step("Nothing went wrong in the pages or the stock", "management", async () => {
  expect(b.errors.length === 0, b.errors.slice(0, 3).join(" | "));
  expect((await one("SELECT count(*)::int AS n FROM stock_mismatches")).n === 0, "Stock does not agree with its movements");
});

await b.close();
await db.end();
console.log(`\n${passed} passed, ${failures.length} failed, ${Math.round((Date.now() - started) / 1000)} s`);
process.exit(failures.length ? 1 : 0);
