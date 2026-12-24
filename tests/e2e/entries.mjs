// Who can enter what. Three browsers side by side, none needing what another one enters:
//   one signs in as each of the 20 people, opens New entry and chooses everything in it;
//   one saves an entry of every kind as Management alone;
//   one tests Sales against the columns of Ray Colors' Sales Orders and Dispatch sheets, with made-up names.
//
//   npm run test:entries        needs the app running (npm run dev). It loads fresh sample data first.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { openBrowser } from "./browser.mjs";

const root = path.resolve(import.meta.dirname, "../..");
process.loadEnvFile(path.join(root, ".env"));
const base = process.env.E2E_URL ?? "http://127.0.0.1:3000";
const password = process.env.DEMO_PASSWORD;
if (!(await fetch(base + "/sign-in").then((r) => r.ok, () => false))) { console.error(`The app is not answering at ${base}. Start it with: npm run dev`); process.exit(2); }
execFileSync(process.execPath, [path.join(root, "packages/db/scripts/demo.mjs")], { stdio: "ignore" });
const pg = createRequire(path.join(root, "packages/db/package.json"))("pg");
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL_OWNER, max: 3 });
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];

const started = Date.now();
let passed = 0;
const failures = [];
const expect = (ok, message) => { if (!ok) throw new Error(message); };
const same = (got, want, what) => expect(JSON.stringify(got) === JSON.stringify(want), `${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);

/** One browser working through its own steps. A failed step does not stop the rest. */
async function lane(body) {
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
  const step = async (title, run) => {
    try {
      const detail = await run();
      passed++;
      console.log(`  PASS  ${title}${detail ? `: ${detail}` : ""}`);
    } catch (e) {
      failures.push(title);
      console.log(`  FAIL  ${title}\n        ${e.message}`);
      await b.closeForm().catch(() => {});
    }
  };
  try {
    await body(b, as, step);
    await step("No errors in the page", async () => expect(b.errors.length === 0, b.errors.slice(0, 3).join(" | ")));
  } finally { await b.close(); }
}

// ---- What each person may enter, written out by hand so that a wrong rule in the app is caught -------------
// form: the title of the form it opens. Without one, the screen opens so that a row can be chosen.
const ENTRIES = {
  "Issue, send out or correct a lot": { at: "/store/stock" },
  "Receive goods": { at: "/store/goods-inward", form: true },
  "Receive a customer return": { at: "/store/customer-returns", form: true },
  "Clear, hold or reject material": { at: "/store/quality" },
  "Send a transfer": { at: "/store/transfers", form: true },
  "Send for job work": { at: "/store/out-and-back", form: true },
  "Send a returnable": { at: "/store/out-and-back", form: true },
  "Start an audit round": { at: "/store/audits", form: true },
  "New work order": { at: "/production/work-orders", form: true },
  "Record production and material back": { at: "/production/work-orders" },
  "New lead": { at: "/sales/leads", form: true },
  "New contact": { at: "/sales/contacts", form: true },
  "New deal": { at: "/sales/deals", form: true },
  "New campaign": { at: "/sales/campaigns", form: true },
  "New document": { at: "/sales/documents", form: true },
  "New quote": { at: "/sales-process/quotes", form: true },
  "New task": { at: "/activities/tasks", form: true },
  "New meeting": { at: "/activities/meetings", form: true },
  "New call": { at: "/activities/calls", form: true },
  "New product": { at: "/masters/products", form: true },
  "New vendor": { at: "/masters/vendors", form: true },
  "New associate": { at: "/masters/associates", form: true },
  "New contact person": { at: "/masters/associates-contact-person", form: true },
  "New sales order": { at: "/sales/sales-orders", form: true },
  "Plan a dispatch": { at: "/sales/sales-orders", button: "Plan dispatch" },
  "Load a vehicle": { at: "/sales/dispatches", button: "Load" },
  "Enter an invoice number": { at: "/sales/dispatches", button: "Invoice" },
  "Let a vehicle out": { at: "/sales/gate" },
  "New party": { at: "/sales/parties", form: true },
  "Ask for Production QC": { at: "/lab/requests", form: true },
  "Ask for Purchase QC": { at: "/lab/requests", form: true },
  "Ask for Store QC": { at: "/lab/requests", form: true },
  "Set QC parameters": { at: "/lab/qc-parameters", button: "Parameters of Green Masterbatch G-20" },
  "New lab test": { at: "/lab/tests", form: true },
  "New item": { at: "/setup/items", form: true },
  "New godown": { at: "/setup/godowns", form: true },
  "New washing category": { at: "/setup/washing-categories", form: true },
  "New job worker": { at: "/setup/job-workers", form: true },
  "New person": { at: "/setup/people", form: true },
  "Enter attendance": { at: "/hr/attendance" },
  "Give an advance": { at: "/hr/advances", form: true },
  "New employee": { at: "/hr/employees", form: true },
};
const all = Object.keys(ENTRIES);
const not = (...out) => all.filter((e) => !out.includes(e));
const keeper = ["Issue, send out or correct a lot", "Send a transfer", "Send for job work", "Send a returnable"];
const managementOnly = ["Start an audit round", "New person"];
const crm = ["New lead", "New deal", "New campaign", "New document", "New quote", "New task", "New meeting", "New call", "New contact", "New associate", "New contact person"];
const salesOnly = [...crm, "New sales order", "Plan a dispatch", "Enter an invoice number", "Let a vehicle out", "New party"];
const labDesk = ["Set QC parameters", "New lab test"];
const lab = ["Ask for Production QC", "Ask for Purchase QC", "Ask for Store QC", ...labDesk];
const payroll = ["Enter attendance", "Give an advance", "New employee"];
const head = not("New vendor", ...managementOnly, ...salesOnly, ...lab, ...payroll, "Clear, hold or reject material");
const selling = [...crm, "New sales order", "Plan a dispatch", "Enter an invoice number", "New party"];
const MAY = {
  management: all, "hr.office": payroll, "qc.head": not("New vendor", ...managementOnly, ...salesOnly, ...payroll),
  "prod.head": [...head, "Ask for Production QC"], "rm.head": [...head, "Ask for Purchase QC", "New vendor"], "fg.head": head, "tech.head": not("New vendor", ...managementOnly, ...salesOnly, ...payroll),
  "lab.incharge": [...lab, "Clear, hold or reject material"], "lab.operator": [], production: ["Ask for Production QC"], purchase: ["Ask for Purchase QC", "New vendor"],
  "rm.incharge": [...keeper, "Receive goods", "Ask for Purchase QC"],
  "wr.incharge": [...keeper, "Record production and material back"],
  "obr.incharge": [...keeper, "Receive a customer return", "Record production and material back"],
  "fg.incharge": [...keeper, "Record production and material back", "Load a vehicle"],
  dispatch: [...keeper, "Record production and material back", "Load a vehicle", "Enter an invoice number", "Let a vehicle out"],
  "sales.head": selling, sales: selling,
  accounts: ["Enter an invoice number"], security: ["Let a vehicle out"], "kd.office": labDesk,
};

const menu = (people) => async (b, as, step) => {
  const items = () => b.js(`return [...$.dialog().querySelectorAll("li a")].map((a) => $.words(a.querySelector("span > span")))`);
  for (const p of people) {
    const want = MAY[p];
    await step(`${p}: ${want.length} entries, each opens`, async () => {
      await as(p);
      await b.goto("/");
      if (!want.length) return expect(!(await b.has("New entry")), "New entry shows, but there is nothing to enter");
      expect(await b.js(`return !!$.button("New entry", document.querySelector("header"))`), "The top bar has no New entry button");
      await b.click("New entry");
      same((await items()).sort(), [...want].sort(), "The menu");
      await b.closeForm();
      const wrong = [];
      for (const label of want) {
        try {
          // Waits for what should happen instead of for a fixed time, so that 110 entries take under a minute.
          await b.js(`
            const wait = async (what, test, ms = 15000) => {
              const end = Date.now() + ms;
              for (;;) { const v = test(); if (v) return v; if (Date.now() > end) throw new Error("gave up waiting for " + what); await $.sleep(25); }
            };
            (await wait("the New entry button", () => $.button("New entry"))).click();
            (await wait("the menu", () => $.dialog() && $.button(arg.label, $.dialog()))).click();
            await wait(arg.at + " to open", () => location.pathname === arg.at && !location.search && document.querySelector("main h1") && !document.querySelector("main .animate-pulse"));
            if (arg.form) {
              const form = await wait("its form", () => $.dialog()?.querySelector("form"));
              const empty = [...form.querySelectorAll('[data-select][data-choices="0"]')].map((s) => $.words(s.closest("[data-field]")));
              if (empty.length) throw new Error("nothing to choose in " + empty.join(", "));
              $.button("Cancel", $.dialog()).click();
            }
            await wait("the form to close", () => !$.dialog());
            if (arg.button) await wait("a " + arg.button + " button on " + arg.at, () => $.button(arg.button, document.querySelector("main table")), 4000);`, { label, ...ENTRIES[label] });
        } catch (err) { wrong.push(`${label}: ${err.message}`); await b.closeForm().catch(() => {}); await b.closeForm().catch(() => {}); }
      }
      expect(!wrong.length, wrong.join("\n        "));
    });
  }
};

// ---- Management alone saves one of everything ---------------------------------------------------------------
const inDays = (d) => new Date(Date.now() + d * 864e5 + 5.5 * 36e5).toISOString().slice(0, 10);
const saved = (r) => expect(r === "saved", r);
const refused = (r, why) => expect(r.startsWith("refused") && why.test(r), `Expected a refusal (${why}), got: ${r}`);

async function management(b, as, step) {
  const enter = (label, fill, check, args) => step(`Management: ${label}`, async () => {
    await as("management");
    if (!(await b.has("New entry"))) await b.goto("/");
    await b.click("New entry");
    await b.click(label);
    await b.until(`return !!$.dialog()?.querySelector("button[type=submit]")`, "the form to open", 20000);
    await fill();
    saved(await b.submit());
    expect(await one(check, args), "It said saved, but it is not in the database");
  });
  await enter("New item", () => b.fill({ "Item code": "FG-TST", Name: "Test Grey Masterbatch", Type: "FG", "Standard pack": "25" }), "SELECT 1 FROM items WHERE item_code = 'FG-TST'");
  await enter("New godown", () => b.fill({ "Short code": "G9", Name: "Unit 9", "Who clears the gate": "false" }), "SELECT 1 FROM godowns WHERE godown_code = 'G9' AND NOT has_guard");
  await enter("New washing category", () => b.fill({ "Short code": "GREY", Name: "Grey wash" }), "SELECT 1 FROM washing_categories WHERE category_code = 'GREY'");
  await enter("New job worker", () => b.fill({ Name: "Test Grinders", State: "Gujarat" }), "SELECT 1 FROM job_workers WHERE name = 'Test Grinders'");
  await enter("New person", () => b.fill({ Name: "Test Person", Position: "Dispatch" }), "SELECT 1 FROM app_users WHERE name = 'Test Person'");
  await enter("Receive goods", async () => {
    await b.fill({ Supplier: "Test Supplier" });
    await b.fill({ Item: "Titanium Dioxide", "Supplier batch no.": "TB-1", Kg: "250", "Landed rate per kg": "200", "Put in": "Unit 1 / Bay C" }, { line: 1 });
  }, "SELECT 1 FROM stock_lots WHERE supplier_batch_no = 'TB-1' AND pool = 'QUARANTINE'");
  await enter("Receive a customer return", () => b.fill({ Party: "Test Plastics", Product: "White Masterbatch W-70", "Lot number it went out with": "D-113", "Kg received back": "25", "Put in": "Unit 3 / Bay C", "Reason for rejection": "Shade off" }), "SELECT 1 FROM customer_returns WHERE party = 'Test Plastics'");
  await enter("Send a transfer", () => b.fill({ From: "Unit 1", To: "Unit 2 / Bay A", Reason: "Test" }).then(() => b.fill({ "Kg from lot D-102 at Unit 1 / Bay A": "100" })), "SELECT 1 FROM transfer_lines tl JOIN stock_lots l ON l.id = tl.lot_id WHERE l.lot_no = 'D-102'");
  for (const [label, fields] of [["Send for job work", { "Job worker": "Demo Pulverisers", Process: "Pulverising" }], ["Send a returnable", { "Going to": "Test Lab", "Why it is going": "Testing" }]])
    await enter(label, async () => { await b.fill({ ...fields, "From godown": "Unit 2" }); await b.fill({ "Kg from lot D-105 at Unit 2 / Bay B": "50" }); },
      `SELECT 1 FROM outwards WHERE purpose = '${label === "Send for job work" ? "Pulverising" : "Testing"}'`);
  await enter("New work order", () => b.fill({ Product: "Black Masterbatch", "Quantity required": "500" }), "SELECT 1 FROM work_orders WHERE planned_kg = 500 AND created_at > now() - interval '2 minutes'");
  await enter("Start an audit round", () => b.fill({ "Counted by": "Demo Technical Head" }), "SELECT 1 FROM audit_rounds WHERE status <> 'cleared'");
  await enter("New party", () => b.fill({ Name: "Test Films", State: "Gujarat", City: "Vapi" }), "SELECT 1 FROM parties WHERE name = 'Test Films'");
  await enter("New sales order", () => b.fill({ Party: "Test Films", Product: "Black Masterbatch", "Quantity, kg": "100" }), "SELECT 1 FROM sales_order_book WHERE party = 'Test Films' AND balance_kg = 100");
  await enter("New vendor", () => b.fill({ Name: "Test Pigments", GSTIN: "24AAAAA0000A1Z5", City: "Vapi" }), "SELECT 1 FROM suppliers WHERE name = 'Test Pigments'");
  await enter("New lead", () => b.fill({ Company: "Test Pipes", Person: "Test Buyer", Mobile: "90000 00001", "How likely": "Hot", State: "Gujarat", "What they need": "Black for pipes" }), "SELECT 1 FROM crm_leads WHERE company = 'Test Pipes' AND category = 'hot' AND status = 'new'");
  await enter("New contact", () => b.fill({ Account: "Test Films", Name: "Test Contact" }), "SELECT 1 FROM crm_contacts WHERE name = 'Test Contact'");
  await enter("New deal", () => b.fill({ "What they need": "Test White", Customer: "Test Films", "Worth, ₹": "42000" }), "SELECT 1 FROM crm_deals WHERE title = 'Test White' AND amount = 42000 AND stage = 'inquiry'");
  await enter("New associate", () => b.fill({ "Company or person": "Test Agent", Country: "Nepal" }), "SELECT 1 FROM crm_associates WHERE name = 'Test Agent' AND business = 'Ray Colors'");
  await enter("New contact person", () => b.fill({ Associate: "Test Agent", Name: "Agent Person", Mobile: "90000 00002" }), "SELECT 1 FROM crm_associate_contacts c JOIN crm_associates s ON s.id = c.associate_id WHERE c.name = 'Agent Person' AND s.name = 'Test Agent'");
  await enter("New product", () => b.fill({ "Product code": "FG-MST", Name: "Test Beige Masterbatch", "Standard pack": "25" }), "SELECT 1 FROM items WHERE item_code = 'FG-MST' AND item_type = 'FG'");
  await enter("New task", () => b.fill({ "Account or lead": "Test Films · Vapi", "What to do": "Send the price list", By: inDays(2) }), "SELECT 1 FROM crm_activities a JOIN parties p ON p.id = a.party_id WHERE a.kind = 'task' AND a.subject = 'Send the price list' AND p.name = 'Test Films'");
  await enter("New meeting", () => b.fill({ "Account or lead": "Test Films · Vapi", "What was said": "Met at their plant" }), "SELECT 1 FROM crm_activities WHERE kind = 'meeting' AND body = 'Met at their plant'");
  await enter("New call", () => b.fill({ "Account or lead": "Test Pipes · Test Buyer · lead", "What it was": "Missed call", "What was said": "Rang once" }), "SELECT 1 FROM crm_activities a JOIN crm_leads l ON l.id = a.lead_id WHERE a.kind = 'call' AND a.direction = 'missed' AND l.company = 'Test Pipes'");
  await step("Management: an activity, a quote and an account lead to each other", async () => {
    await b.goto("/activities/meetings");
    await b.click("Test Films");
    await b.until(`return location.pathname === "/sales/accounts" && $.words(document.querySelector("main")).includes("Met at their plant")`, "the account with its history", 15000);
    await b.goto("/masters/vendors");
    expect((await b.text()).includes("Test Pigments"), "The vendor is not listed");
    await b.goto("/integrations/salesinbox");
    expect((await b.text()).includes("No mailbox is connected yet"), "SalesInbox does not say that nothing is connected");
  });
  await enter("New quote", async () => {
    await b.fill({ Customer: "Test Films", "What it is for": "Test Black, 100 kg" });
    await b.fill({ Product: "Black Masterbatch", Kg: "100", "Rate per kg, ₹": "250" }, { line: 1 });
  }, "SELECT 1 FROM crm_quote_list WHERE subject = 'Test Black, 100 kg' AND total = 29500 AND stage = 'draft'");
  await step("Management: changes the draft quote, sends it, and revises it", async () => {
    const no = (await one("SELECT quote_no FROM crm_quotes WHERE subject = 'Test Black, 100 kg'")).quote_no;
    await b.goto("/sales-process/quotes");
    await b.click(no);
    await b.click("Change");
    await b.fill({ "Rate per kg, ₹": "240" }, { line: 1 });
    saved(await b.submit());
    await b.click("Mark as sent");
    saved(await b.submit());
    await b.click("Revise");
    await b.fill({ "Rate per kg, ₹": "230" }, { line: 1 });
    saved(await b.submit());
    expect(await one(`SELECT 1 FROM crm_quote_list n JOIN crm_quote_list o ON o.id = n.revises_id WHERE n.quote_no = '${no}' AND n.revision = 1 AND n.stage = 'draft' AND n.total = 27140 AND o.stage = 'sent' AND o.total = 28320`), "The revision or the quote it revises is wrong");
  });
  await enter("New campaign", () => b.fill({ Name: "Test Fair 2027", Type: "Exhibition", Status: "Running", "Spent, ₹": "9000" }), "SELECT 1 FROM crm_campaigns WHERE name = 'Test Fair 2027' AND status = 'active' AND spent = 9000");
  await step("Management: a lead added on a campaign counts there", async () => {
    await b.goto("/sales/campaigns");
    await b.click("Test Fair 2027");
    await b.click("New lead");
    await b.fill({ Company: "Test Fair Visitor" });
    saved(await b.submit());
    expect((await b.text()).includes("Test Fair Visitor"), "The lead is not on its campaign");
    expect((await b.text()).includes("₹9,000"), "The cost per lead is not worked out");
  });
  // A file is given to the form as a person choosing it would, large enough to be sent in several parts.
  const choose = (file, kb) => b.js(`
    const bytes = new Uint8Array(arg.kb * 1024).map((_, i) => (i * 7 + (i >> 9)) % 256), all = new DataTransfer();
    all.items.add(new File([bytes], arg.file));
    const e = $.dialog().querySelector("input[type=file]");
    e.files = all.files;
    e.dispatchEvent(new Event("change", { bubbles: true }));`, { file, kb });
  await enter("New document", async () => {
    await choose("Test prices (2027) ₹.pdf", 4000);
    await b.fill({ About: "Test Films · Vapi", "What it is": "Price list", Note: "From January" });
  }, "SELECT 1 FROM crm_document_list WHERE name = 'Test prices (2027) ₹' AND kind = 'Price list' AND about = 'Test Films' AND size = 4096000");
  await step("Management: the document is on its account, opens as it was sent, and can be removed", async () => {
    const { id } = await one("SELECT id FROM crm_document_list WHERE file_name LIKE 'Test prices%'");
    const got = await b.js(`
      const r = await fetch("/api/crm/document?id=" + arg), all = new Uint8Array(await r.arrayBuffer());
      return { status: r.status, type: r.headers.get("content-type"), as: r.headers.get("content-disposition"), size: all.length, same: all.every((v, i) => v === (i * 7 + (i >> 9)) % 256) };`, id);
    same(got, { status: 200, type: "application/pdf", as: "inline; filename*=UTF-8''Test%20prices%20%282027%29%20%E2%82%B9.pdf", size: 4096000, same: true }, "The file");
    await b.goto("/sales/accounts");
    await b.click("Test Films");
    await b.until(`return $.words(document.querySelector("main")).includes("Test prices (2027)")`, "the document on the account", 15000);
    await b.goto("/sales/documents");
    await b.menu("Test prices (2027) ₹", "Remove");
    saved(await b.submit());
    expect(!(await b.text()).includes("Test prices"), "It still shows");
  });
  await step("Management: a program is refused as a document, and so is no file at all", async () => {
    await b.goto("/sales/documents");
    await b.click("New document");
    refused(await b.submit(), /Choose a file/);
    await choose("setup.exe", 1);
    refused(await b.submit(), /cannot be kept here/);
    await b.closeForm();
  });
  await step("Another business's records: Management reads them, Sales does not find them", async () => {
    await db.query(`WITH p AS (INSERT INTO parties (name, state, business) VALUES ('Test Mills', 'Goa', 'Darteno') RETURNING id)
      INSERT INTO crm_deals (title, party_id, stage, stage_name, owner_name, business, extra) SELECT 'Twin mill', id, 'quotation', 'Final Negotiation', 'Outside Owner', 'Darteno', '{"Model": "TM-9"}' FROM p`);
    await b.goto("/sales/deals");
    await b.click("Darteno");
    await b.click("Twin mill");
    const text = await b.text();
    for (const t of ["Final Negotiation", "TM-9", "Outside Owner", "kept as it was in Zoho"]) expect(text.includes(t), `"${t}" is not on the deal`);
    for (const t of ["Move stage", "Log a call or note", "Make a quote"]) expect(!text.includes(t), `"${t}" is offered`);
    await b.goto("/sales/parties");
    expect(!(await b.text()).includes("Test Mills"), "It is among the parties that Sales sells to");
    await as("sales");
    await b.goto("/sales/accounts");
    expect(!(await b.text()).includes("Test Mills"), "Sales sees another business's customer");
    await as("management");
  });
  await step("Management: calls the lead, sets a follow-up, finishes it, and makes it a customer", async () => {
    await b.goto("/sales/leads");
    await b.click("Test Pipes");
    await b.click("Log a call or note");
    await b.fill({ "What it was": "I called them", "Result of the call": "Interested", "What was said": "Wants a trial", "Next follow-up": inDays(0), "What to do then": "Send the trial sample" });
    saved(await b.submit());
    expect(await one("SELECT 1 FROM crm_leads WHERE company = 'Test Pipes' AND status = 'contacted'"), "The lead is not marked contacted");
    await b.goto("/activities/tasks");
    await b.click("Done");
    await b.fill({ "What came of it": "Sent by courier" });
    saved(await b.submit());
    expect(await one("SELECT 1 FROM crm_activities WHERE kind = 'task' AND done_at IS NOT NULL AND outcome = 'Sent by courier'"), "The follow-up is not done");
    await b.goto("/sales/leads");
    await b.click("Test Pipes");
    await b.click("Make a customer");
    await b.fill({ "Start a deal for": "Black for pipes" });
    saved(await b.submit());
    expect(await one("SELECT 1 FROM crm_deals d JOIN parties p ON p.id = d.party_id JOIN crm_contacts c ON c.id = d.contact_id WHERE p.name = 'Test Pipes' AND c.name = 'Test Buyer'"), "No customer with its contact and deal");
  });
  await step("Management: moves a deal on the board, by dragging it", async () => {
    await b.goto("/sales/deals");
    await b.click("Board");
    await b.js(`
      const lane = (name) => document.querySelector('main section[aria-label="' + name + '"]'), data = new DataTransfer();
      const fire = (e, type) => e.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
      const card = [...lane("Inquiry received").querySelectorAll("li")].find((c) => $.words(c).includes("Test White"));
      if (!card?.draggable) throw new Error("The card cannot be dragged");
      fire(card, "dragstart"); await $.sleep(50); fire(lane("R&D"), "dragover"); await $.sleep(50); fire(lane("R&D"), "drop");`);
    await b.until(`return !!$.dialog()`, "the form to move it");
    saved(await b.submit());
    expect(await one("SELECT 1 FROM crm_deals WHERE title = 'Test White' AND stage = 'rnd'"), "It is not at R&D");
    await b.until(`return $.words(document.querySelector('main section[aria-label="R&D"]')).includes("Test White")`, "the card in its new lane");
    await b.goto("/sales/deals");
    expect(await b.js(`return $.button("Board").ariaPressed === "true"`), "The board is not remembered");
    await b.click("List");
  });
  await step("Management: filters leads, orders them, and finds the list as it was after opening one", async () => {
    await b.goto("/sales/leads");
    await b.click("Filters");
    await b.click("Hot");
    await b.js(`$.popover().hidePopover()`);
    const only = async () => { const t = await b.text("main table"); expect(t.includes("Test Pipes") && !t.includes("Test Fair Visitor"), "The filter does not hold"); };
    await only();
    await b.click("Test Pipes");
    await b.click("All leads");
    await b.until(`return !!document.querySelector("main table")`, "the list");
    await only();
    await b.click("Clear all");
    await b.click("Sort");
    await b.click("Company, A to Z");
    await b.js(`$.popover().hidePopover()`);
    const first = await b.js(`return [...document.querySelectorAll("main tbody tr td:first-child button")].map((e) => $.words(e))`);
    same(first, [...first].sort((x, y) => x.localeCompare(y, "en", { sensitivity: "base", numeric: true })), "The order");
    expect(first.length > 1, "The filter was not cleared");
  });
  await step("Management: the calendar shows today's meeting", async () => {
    await b.goto("/activities/calendar");
    const text = await b.text();
    expect(text.includes("Met at their plant"), "The meeting is not on its day");
    await b.click("Meetings", { within: "main" });
    expect(!(await b.text()).includes("Met at their plant"), "Leaving meetings out does nothing");
  });
  await step("On a phone the lists, boards and calendar fit", async () => {
    await b.viewport(390, 844, true);
    try {
      for (const [at, tap] of [["/activities/tasks"], ["/activities/tasks", "Board"], ["/sales/leads"], ["/sales/leads", "New lead"], ["/activities/calendar"], ["/sales-process/quotes"]]) {
        await b.goto(at);
        if (tap) await b.click(tap);
        const over = await b.js(`return ($.dialog() ?? document.documentElement).scrollWidth - 390`);
        if (tap === "Board") await b.click("List");
        expect(over <= 0, `${at} ${tap ?? ""} is ${over} px too wide`);
      }
    } finally { await b.closeForm(); await b.viewport(); }
  });
  await step("Management: clears material from Quarantine", async () => {
    await b.goto("/store/quality");
    await b.clickInRow("TB-1", "Clear");
    await b.fill({ "Kg cleared": "250", "Test note": "Test passed" });
    saved(await b.submit());
    expect(await one("SELECT 1 FROM stock_lots l JOIN stock_locations s ON s.lot_id = l.id WHERE supplier_batch_no = 'TB-1' AND pool = 'RM' AND qty_kg = 250"), "It is not in RM");
  });
}

// ---- Sales against the sheets ------------------------------------------------------------------------------
async function sales(b, as, step) {
  const orderOf = (item) => one("SELECT * FROM sales_order_book WHERE party = 'Sample Pipes' AND item_code = $1", [item]);
  const num = (o, ...keys) => keys.map((k) => Number(o[k]));
  const book = async (item, fields) => {
    await b.goto("/sales/sales-orders");
    await b.click("New order");
    await b.fill({ Party: "Sample Pipes", Product: item, ...fields });
    saved(await b.submit());
    return orderOf(item);
  };
  const plan = async (o, kg, unit) => {
    await b.goto("/sales/sales-orders");
    await b.clickInRow(o.so_no, "Plan dispatch");
    await b.fill({ "From unit": unit, Kg: kg });
    const r = await b.submit();
    saved(r);
    return (await one("SELECT dispatch_no AS no FROM dispatches ORDER BY id DESC LIMIT 1")).no;
  };
  const load = async (no, lot, kg, vehicle) => {
    await b.goto("/sales/dispatches");
    await b.clickInRow(no, "Load");
    await b.fill({ "Vehicle no.": vehicle, [`Kg from lot ${lot} at Unit 3 / Bay A`]: kg });
    saved(await b.submit());
  };
  const invoice = async (no, invoiceNo) => {
    await b.goto("/sales/dispatches");
    await b.clickInRow(no, "Invoice");
    await b.fill({ "Invoice no.": invoiceNo });
    return b.submit();
  };
  const letOut = async (vehicle, no) => {
    await b.goto("/sales/gate");
    await b.clickInRow(no, "Let out");
    await b.fill({ "Vehicle no. at the gate": vehicle });
    saved(await b.submit());
  };
  let white, black, d1, d2, d3, d4;

  await step("Sales Orders sheet: every column is entered and shown", async () => {
    await as("sales");
    await b.goto("/sales/parties");
    await b.click("New party");
    await b.fill({ Name: "Sample Pipes", State: "Gujarat", City: "Rajkot" });
    saved(await b.submit());
    white = await book("FG-WHT", { "Quantity, kg": "500", "Party's PO no.": "SP-PO-7", "Dispatch by": inDays(3), "Preferred transporter": "Sample Roadlines", "Transportation terms": "To Pay", Remarks: "HDPE pipe" });
    black = await book("FG-BLK", { "Quantity, kg": "300", "Party's PO no.": "SP-PO-7", "Transportation terms": "Paid" });
    const row = (await b.goto("/sales/sales-orders"), await b.row(white.so_no)).join(" | ");
    for (const word of [white.so_no, "Sample Pipes", "White Masterbatch W-70", "500", "PO SP-PO-7", "Sample Roadlines", "To Pay", "HDPE pipe"]) expect(row.includes(word), `"${word}" is not in the row: ${row}`);
    same(num(white, "ordered_kg", "dispatched_kg", "balance_kg"), [500, 0, 500], "Quantity, dispatched, balance");
    return `${white.so_no} and ${black.so_no}`;
  });

  await step("More than the balance cannot be planned", async () => {
    await b.goto("/sales/sales-orders");
    await b.clickInRow(white.so_no, "Plan dispatch");
    await b.fill({ "From unit": "Unit 3", Kg: "501" });
    refused(await b.submit(), /left|balance|500/i);
    await b.closeForm();
  });

  await step("Part dispatch of two products; Dispatch corrects the unit", async () => {
    d1 = await plan(white, "200", "Unit 1");
    d2 = await plan(black, "100", "Unit 3");
    await as("dispatch");
    await b.goto("/sales/dispatches");
    await b.menu(d1, "Change unit");
    await b.fill({ "Load it from": "Unit 3", Reason: "Stock is at Unit 3" });
    saved(await b.submit());
    await load(d1, "D-113", "200", "GJ 05 TT 1111");
    await load(d2, "D-114", "100", "GJ05TT1111");
    same(num(await orderOf("FG-WHT"), "dispatched_kg", "balance_kg"), [200, 300], "White dispatched and balance");
    same(num(await orderOf("FG-BLK"), "dispatched_kg", "balance_kg"), [100, 200], "Black dispatched and balance");
  });

  await step("One invoice for both products, entered by Dispatch", async () => {
    saved(await invoice(d1, "SP/101"));
    saved(await invoice(d2, "SP/101"));
    same((await one("SELECT count(*)::int AS n FROM dispatches WHERE invoice_no = 'SP/101'")).n, 2, "Dispatches on the invoice");
  });

  await step("Unit 3 has no guard, so Dispatch lets the vehicle out", async () => {
    await letOut("gj-05-tt-1111", d1);
    await letOut("GJ05TT1111", d2);
    same((await one("SELECT count(*)::int AS n FROM dispatches WHERE invoice_no = 'SP/101' AND status = 'gone'")).n, 2, "Dispatches gone");
  });

  await step("The Dispatch sheet's columns are on the dispatch row", async () => {
    await b.goto("/sales/dispatches");
    await b.click("Show gone and cancelled");
    const row = (await b.row(d1)).join(" | ");
    for (const word of [white.so_no, "D-113", "White Masterbatch W-70", "SP/101", "Sample Pipes", "200", "Unit 3", "GP-"]) expect(row.includes(word), `"${word}" is not in the row: ${row}`);
  });

  await step("Adjustment by Sales changes the balance", async () => {
    await as("sales.head");
    await b.goto("/sales/sales-orders");
    await b.menu(white.so_no, "Change quantity");
    await b.fill({ "Kg to add": "-50", Reason: "Party needs less" });
    saved(await b.submit());
    // Balance = Quantity + Adjustment - Dispatched, as on the sheet.
    same(num(await orderOf("FG-WHT"), "dispatched_kg", "balance_kg"), [200, 250], "Dispatched and balance");
    const row = (await b.row(white.so_no)).join(" | ");
    expect(/250/.test(row) && /-50 changed/.test(row.replace("−", "-")), `The change is not shown: ${row}`);
  });

  await step("A past due date with a balance shows as late", async () => {
    await db.query("UPDATE sales_orders SET dispatch_by = (now() AT TIME ZONE 'Asia/Kolkata')::date - 2 WHERE so_no = $1", [white.so_no]);
    await b.goto("/sales/sales-orders");
    expect(/2 days late/.test((await b.row(white.so_no)).join(" ")), "The row does not say 2 days late");
  });

  await step("The rest goes; Sales and Accounts can enter the invoice too", async () => {
    d3 = await plan(white, "250", "Unit 3");
    d4 = await plan(black, "200", "Unit 3");
    await as("dispatch");
    await load(d3, "D-113", "250", "GJ05TT2222");
    await load(d4, "D-114", "200", "GJ05TT3333");
    await as("sales");
    saved(await invoice(d3, "SP/102"));
    await as("accounts");
    refused(await invoice(d4, "SP/102"), /already on another dispatch/);
    await b.closeForm();
    saved(await invoice(d4, "SP/103"));
  });

  await step("Security can let it out too, and the finished orders close themselves", async () => {
    await as("security");
    await letOut("GJ05TT2222", d3);
    await letOut("GJ05TT3333", d4);
    for (const item of ["FG-WHT", "FG-BLK"]) {
      const o = await orderOf(item);
      same([Number(o.balance_kg), o.status, o.close_reason], [0, "closed", "Fully dispatched"], item);
    }
  });

  await step("Store's books agree with Sales", async () => {
    const s = Object.fromEntries((await db.query(`SELECT l.lot_no, sum(sl.qty_kg)::float AS kg FROM stock_locations sl JOIN stock_lots l ON l.id = sl.lot_id WHERE l.pool = 'FG' AND l.lot_no IN ('D-113', 'D-114') GROUP BY 1`)).rows.map((r) => [r.lot_no, r.kg]));
    same([s["D-113"], s["D-114"]], [1026 - 450, 2150 - 300], "Kg left in D-113 and D-114");
  });
}

await Promise.all([lane(menu(Object.keys(MAY))), lane(management), lane(sales)]);
await db.end();
console.log(`\n${passed} passed, ${failures.length} failed, in ${Math.round((Date.now() - started) / 1000)} s`);
process.exit(failures.length ? 1 : 0);
