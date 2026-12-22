// Takes one clean photo of each ERP screen that replaces a tab of Ray Colors' Excel, for
// docs/excel-photos.md. Uses the sample data, signed in as the person who would use each screen.
//
//   node tests/e2e/excel-photos.mjs          needs the app running (npm run dev)
//
// It loads fresh sample data first, which signs everyone out.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { openBrowser } from "./browser.mjs";

const root = path.resolve(import.meta.dirname, "../..");
process.loadEnvFile(path.join(root, ".env"));
const base = process.env.E2E_URL ?? "http://127.0.0.1:3000";
const out = path.join(root, "docs/excel-photos");

const up = await fetch(base + "/sign-in").then((r) => r.ok, () => false);
if (!up) { console.error(`The app is not answering at ${base}. Start it with: npm run dev`); process.exit(2); }
execFileSync(process.execPath, [path.join(root, "packages/db/scripts/demo.mjs")], { stdio: "ignore" });
mkdirSync(out, { recursive: true });

const b = await openBrowser({ base, width: 1440, height: 900 });
let who = "";
async function as(username) {
  if (who === username) return;
  if (who) await b.signOut();
  let r = await b.signIn(username, process.env.DEMO_PASSWORD);
  for (let i = 0; i < 3 && /did not answer/.test(r); i++) { await b.sleep(4000); r = await b.signIn(username, process.env.DEMO_PASSWORD); }
  if (r !== "in") throw new Error(`${username} could not sign in`);
  who = username;
}
const pool = async (name) => { await b.click(name, { within: "[role=group][aria-label=Pool]" }); await b.sleep(500); };
const firstRowMenu = async (item) => {
  await b.until(`return !!document.querySelector('main button[aria-label^="More for lot"]')`, "a row menu");
  await b.js(`document.querySelector('main button[aria-label^="More for lot"]').click()`);
  await b.sleep(300);
  await b.click(item);
  await b.sleep(600);
};

const failed = [];
async function photo(file, user, how) {
  try {
    await as(user);
    await how();
    await b.sleep(500);
    await b.shot(path.join(out, file));
    console.log(`  ok    ${file}`);
  } catch (e) {
    failed.push(file);
    console.log(`  FAIL  ${file}: ${e.message}`);
  }
  await b.closeForm().catch(() => {});
}

await photo("01-goods-inward.png", "rm.incharge", () => b.goto("/store/goods-inward"));
await photo("02-goods-inward-form.png", "rm.incharge", async () => { await b.goto("/store/goods-inward"); await b.click("Receive goods"); });
await photo("03-quality.png", "qc.head", () => b.goto("/store/quality"));
await photo("04-work-orders.png", "prod.head", () => b.goto("/production"));
await photo("05-issue-material-form.png", "rm.incharge", async () => { await b.goto("/production"); await firstRowMenu("Issue material"); });
await photo("06-rm-stock.png", "management", async () => { await b.goto("/store/stock"); await pool("RM"); });
await photo("07-reports.png", "management", () => b.goto("/store/reports"));
await photo("08-production-form.png", "fg.incharge", async () => { await b.goto("/production"); await firstRowMenu("Production and material back"); });
await photo("09-job-card.png", "prod.head", () => b.goto("/production/card/1"));
await photo("10-fg-stock.png", "management", async () => { await b.goto("/store/stock"); await pool("FG"); });
await photo("11-send-out-form.png", "fg.incharge", async () => { await b.goto("/store/stock"); await pool("FG"); await firstRowMenu("Move or send out"); });
await photo("12-transfers.png", "dispatch", () => b.goto("/store/transfers"));
await photo("13-challan.png", "dispatch", () => b.goto("/store/challan/1"));
await photo("14-washing-stock.png", "management", async () => { await b.goto("/store/stock"); await pool("Washing"); });
await photo("15-washing-categories.png", "management", () => b.goto("/setup/washing-categories"));
await photo("16-customer-returns.png", "obr.incharge", () => b.goto("/store/customer-returns"));
await photo("17-home.png", "management", () => b.goto("/"));

await b.close();
console.log(failed.length ? `\n${failed.length} photo(s) failed: ${failed.join(", ")}` : `\nAll photos saved in docs/excel-photos`);
process.exit(failed.length ? 1 : 0);
