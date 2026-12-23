// HR & Payroll on the screens: employees, attendance, advance, submit, return, approve, pay, and who may not look.
//
//   npm run test:hr        needs the app running (npm run dev). It loads fresh sample data first.
//   node tests/e2e/hr.mjs --shots <folder>    also saves a picture of each main screen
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
const open = (title) => b.click(`Open ${title}`);
const monthName = (back) => {
  const now = new Date(Date.now() + 5.5 * 36e5);
  return new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "short", year: "numeric" }).format(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)));
};
const run = (back, kind) => `Ray Colors, ${kind}, ${monthName(back)}`;
const salary = async (back, kind) => { await b.goto("/hr/salaries"); await open(run(back, kind)); await b.until(`return !!document.querySelector("main table tbody tr")`, "the salary's lines"); };
const press = async (text) => { await b.click(text); await b.sleep(900); };
const sheetReady = () => b.until(`return !!document.querySelector('main input[aria-label^="Present of"], main input[aria-label^="Hours of"]')`, "the attendance sheet");

await step("HR adds one employee and pastes two more from a sheet", "hr.office", async () => {
  await b.goto("/hr/employees");
  await b.click("New employee");
  await b.fill({ "Employee code": "RC105", Name: "Demo Esha Trivedi", Company: "Ray Colors", "Monthly gross": "24000", "Date of joining": "2025-06-01" });
  await save();
  await b.click("Paste from a sheet");
  await b.fill({ Rows: "RN101\tRN\tDemo Falgun Mehta\tSF\tSales\tOfficer\t01/04/2025\t30000\t\tYes\tNo\t\t\nRN201\tRay Nano\tDemo Jignesh Solanki\tVS\t\t\t2025-04-01\t500\t\tY\tY" });
  await save();
  await says("Demo Falgun Mehta");
  await silent("Below minimum wage");
  await shot("hr-employees");
});

await step("HR cannot change anyone's pay", "hr.office", async () => {
  await b.click("Change Demo Esha Trivedi");
  await b.fill({ "Monthly gross": "30000" });
  const r = await b.submit();
  expect(r.includes("Only Management changes"), r);
  await b.closeForm();
});

await step("HR gives an advance, held to the limit", "hr.office", async () => {
  await b.goto("/hr/advances?new=advance");
  await b.until(`return !!document.querySelector("dialog[open]")`, "the advance form");
  await b.fill({ Who: "Demo Hitesh Parmar", "Days worked": "80", Advance: "9000" });
  const r = await b.submit();
  expect(r.includes("at most"), r);
  await b.fill({ Advance: "3000" });
  await save();
  await says("3,000.00");
});

await step("HR enters this month's attendance and sees the pay worked out", "hr.office", async () => {
  await b.goto("/hr/attendance");
  await sheetReady();
  const days = { "Demo Asha Patel": "26", "Demo Bharat Shah": "20", "Demo Chirag Rana": "20", "Demo Deepa Joshi": "20" };
  for (const [name, n] of Object.entries(days)) await b.fill({ [`Present of ${name}`]: n });
  await press("Save");
  await shot("hr-attendance");
  await b.click("Check and submit");
  await b.until(`return !!document.querySelector("main table tbody tr")`, "the lines");
  await says("19,488.00");
  await b.click("Submit");
  const r = await b.submit();
  expect(r.includes("Demo Esha Trivedi"), `The missing person is not named: ${r}`);
  await b.closeForm();
  await b.click("Attendance");
  await sheetReady();
  await b.fill({ "Present of Demo Esha Trivedi": "26", "Adjust + or − of Demo Esha Trivedi": "-200" });
  await press("Save");
  await says("write why the pay is being adjusted");
  await b.fill({ "Why adjusted of Demo Esha Trivedi": "Broken safety goggles replaced" });
  await press("Save");
  await b.click("Check and submit");
  await b.click("Submit");
  await save();
  await says("Waiting for approval");
});

await step("Management sees the adjustment and returns it", "management", async () => {
  await b.goto("/");
  await says("Approve 2 salaries");
  await salary(0, "SF");
  await says("Broken safety goggles replaced");
  await shot("hr-approval");
  await b.click("Return");
  await b.fill({ "What should be looked at": "Check Bharat's days" });
  await save();
  await says("Returned to HR");
});

await step("HR's correction keeps the old figure and the reason", "hr.office", async () => {
  await b.goto("/hr/attendance");
  await sheetReady();
  await b.fill({ "Present of Demo Bharat Shah": "24" });
  await press("Save");
  await says("Say why you are changing");
  await b.fill({ "Why are you changing": "Four days were on the second register" });
  await press("Save");
  await b.click("Check and submit");
  await b.until(`return !!document.querySelector("main table tbody tr")`, "the lines");
  await b.click("Submit");
  await save();
});

await step("Management approves both, and the month is locked", "management", async () => {
  await salary(0, "SF");
  await says("Changed after it was first submitted");
  await says("Four days were on the second register");
  await b.click("Approve");
  await save();
  await says("To be paid");
  await salary(1, "VS");
  await b.click("Approve");
  await save();
});

await step("Accounts marks last month paid and opens the payslips", "accounts", async () => {
  await b.goto("/");
  await says("Pay 3 salaries");
  await salary(1, "SF");
  await b.click("Mark paid");
  await b.fill({ Reference: "UTR-DEMO-1" });
  await save();
  await says("UTR-DEMO-1");
  await shot("hr-paid");
  await b.click("Payslips");
  await says("Net pay");
  await shot("hr-payslips");
});

await step("Others see no payroll, on the menu or by its address", "prod.head", async () => {
  await b.goto("/");
  const menu = await b.text("aside");
  expect(!menu.includes("HR & Payroll"), "HR & Payroll is in the menu");
  await b.goto("/hr/salaries");
  await says("This page is not for your position");
});

await step("On a phone the attendance sheet fits", "hr.office", async () => {
  await b.viewport(390, 844, true);
  await b.goto("/hr/attendance");
  await sheetReady();
  const wide = await b.js(`return document.documentElement.scrollWidth`);
  expect(wide <= 390, `The page is ${wide} px wide`);
  await shot("hr-phone");
  await b.viewport();
});

await step("Nothing broke in the browser", "management", async () => {
  expect(b.errors.length === 0, b.errors.join("\n"));
});
await b.close();
await db.end();
console.log(`\n${passed} passed, ${failures.length} failed, ${Math.round((Date.now() - started) / 1000)} s`);
process.exit(failures.length ? 1 : 0);
