// CRM: who sees it, leads to customers, deals through their stages, follow-ups, and the import from Zoho.
// Everyone in here is made up.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
// @ts-expect-error plain .mjs scripts, no types
import { importZoho, plainText, stateName } from "../scripts/import-zoho.mjs";
// @ts-expect-error plain .mjs scripts, no types
import { importZohoFiles } from "../scripts/import-zoho-files.mjs";
import { app, as, call, closePools, insert, makeItem, makeUser, one, owner, refused } from "./helpers.js";

let sales: string, head: string, mgmt: string, rmHead: string, purchase: string, accounts: string;
let party: string;
const name = (s: string) => `${s} ${Math.random().toString(36).slice(2, 8)}`;
const today = () => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
const list = (by: string, fn: string, ...args: unknown[]) => as(by, async (c) => (await c.query(`SELECT * FROM ${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")})`, args)).rows);
const row = async (sql: string, ...args: unknown[]) => (await owner.query(sql, args)).rows[0];

beforeAll(async () => {
  [sales, head, mgmt, rmHead, purchase, accounts] = (await Promise.all(["SALES", "SALES_HEAD", "MANAGEMENT", "RM_HEAD", "PURCHASE", "ACCOUNTS"].map((p) => makeUser(p)))) as [string, string, string, string, string, string];
  party = await insert("INSERT INTO parties (name, state) VALUES ($1, 'Gujarat')", name("Buyer"));
});
afterAll(closePools);

describe("who sees it", () => {
  test("only Sales and Management read or write it", async () => {
    for (const fn of ["crm_leads_for_me", "crm_contacts_for_me", "crm_deals_for_me", "crm_customers_for_me", "crm_quotes_for_me", "crm_associates_for_me", "crm_campaigns_for_me", "crm_documents_for_me"]) {
      for (const who of [sales, head, mgmt]) await list(who, fn);
      for (const who of [rmHead, accounts, purchase]) await refused(list(who, fn), "RC007");
    }
    await refused(list(accounts, "crm_timeline_for_me", null, null), "RC007");
    await refused(list(accounts, "crm_activities_for_me", "call"), "RC007");
    await refused(call(accounts, "save_crm_lead", null, { company: "X" }), "RC007");
    await refused(call(rmHead, "log_crm_activity", "party", party, "note", "x", null, null, null, null), "RC007");
  });
  test("the tables themselves are closed to the app", async () => {
    for (const t of ["crm_leads", "crm_contacts", "crm_deals", "crm_activities", "crm_lead_list", "crm_activity_list", "zoho_originals", "crm_quotes", "crm_quote_lines", "crm_associates", "crm_associate_contacts", "crm_quote_list", "crm_products", "crm_campaigns", "crm_campaign_list", "crm_documents", "crm_document_parts", "crm_document_list"]) await refused(app.query(`SELECT * FROM ${t}`), "42501");
  });
  test("Purchase and the RM Store Head change suppliers; others cannot", async () => {
    const add = (by: string) => as(by, (c) => c.query("INSERT INTO suppliers (name) VALUES ($1)", [name("Supplier")]));
    await add(purchase);
    await add(rmHead);
    await add(mgmt);
    await refused(add(sales), "RC007");
  });
});

describe("a lead", () => {
  test("becomes contacted by a call that was answered, and a customer with its person and a deal", async () => {
    const company = name("Lead Co");
    const id = await call(sales, "save_crm_lead", null, { company, person: "A Person", mobile: "90000 00000", category: "hot", requirement: "Green, 200 kg" });
    await call(sales, "log_crm_activity", "lead", id, "call", "Rang out", "out", "No answer", null, null);
    expect(await row("SELECT status, owner_id FROM crm_leads WHERE id = $1", id)).toEqual({ status: "new", owner_id: sales });
    await call(sales, "log_crm_activity", "lead", id, "call", "Wants a sample", "out", "Interested", today(), "Send it");
    expect((await row("SELECT status FROM crm_leads WHERE id = $1", id)).status).toBe("contacted");
    await refused(call(sales, "make_crm_customer", id, null, null, null), "RC008", /State/);
    const p = await call(sales, "make_crm_customer", id, null, "Gujarat", "Green Masterbatch");
    expect(await one("SELECT name, state, contact_name FROM parties WHERE id = $1", p)).toEqual({ name: company, state: "Gujarat", contact_name: "A Person" });
    expect(await row("SELECT d.title, c.name, d.stage FROM crm_deals d JOIN crm_contacts c ON c.id = d.contact_id WHERE d.party_id = $1", p)).toEqual({ title: "Green Masterbatch", name: "A Person", stage: "inquiry" });
    await refused(call(sales, "make_crm_customer", id, null, "Gujarat", null), "RC008", /already/);
    await refused(call(sales, "set_crm_lead_status", id, "not_relevant", null), "RC008", /already/);
    // Each kind has its own list: what is open comes first.
    const tasks = await list(sales, "crm_activities_for_me", "task"), done = tasks.findIndex((a) => !a.is_open);
    expect(tasks.some((a) => a.party_id === p && a.is_open)).toBe(true);
    expect(done === -1 || tasks.slice(done).every((a) => !a.is_open)).toBe(true);
    expect((await list(sales, "crm_activities_for_me", "call")).filter((a) => a.party_id === p).map((a) => a.body)).toEqual(["Wants a sample", "Rang out"]);
    // What was said to the lead is on the customer's history too.
    expect((await list(sales, "crm_timeline_for_me", "party", p)).map((a) => a.kind).sort()).toEqual(["call", "call", "change", "task"]);
  });
  test("does not make a second party of a company that is there", async () => {
    const id = await call(sales, "save_crm_lead", null, { company: (await one("SELECT upper(name) AS n FROM parties WHERE id = $1", party)).n });
    await refused(call(sales, "make_crm_customer", id, null, "Gujarat", null), "RC008", /already a party/);
    expect(await call(sales, "make_crm_customer", id, party, null, null)).toBe(party);
  });
  test("cannot be given to someone outside Sales, or changed when it does not exist", async () => {
    await refused(call(sales, "save_crm_lead", null, { company: "X", owner_id: accounts }), "RC008", /Sales or Management/);
    await refused(call(sales, "save_crm_lead", 999999, { company: "X" }), "RC008", /no such lead/);
  });
});

describe("a deal", () => {
  test("moves through its stages, and is not lost without a reason", async () => {
    const d = await call(sales, "save_crm_deal", null, { title: "White, 500 kg", party_id: party, amount: "210000", is_new: false });
    await call(sales, "move_crm_deal", d, "trial", "Sent 5 kg");
    await refused(call(sales, "move_crm_deal", d, "trial", null), "RC008", /already/);
    await refused(call(sales, "move_crm_deal", d, "lost", " "), "RC008", /Why it was lost/);
    await call(head, "move_crm_deal", d, "lost", "Price");
    expect(await row("SELECT stage, lost_reason, probability, closes_on::text FROM crm_deals WHERE id = $1", d)).toEqual({ stage: "lost", lost_reason: "Price", probability: 0, closes_on: today() });
    await call(head, "move_crm_deal", d, "won", null);
    expect((await row("SELECT lost_reason FROM crm_deals WHERE id = $1", d)).lost_reason).toBeNull();
    expect((await list(sales, "crm_timeline_for_me", "deal", d)).map((a) => a.subject)).toEqual(["Lost → Won", "Trial sample sent → Lost", "Inquiry received → Trial sample sent"]);
  });
  test("takes a contact only from its own customer", async () => {
    const other = await insert("INSERT INTO parties (name, state) VALUES ($1, 'Gujarat')", name("Other"));
    const c = await call(sales, "save_crm_contact", null, { party_id: other, name: "Someone" });
    await refused(call(sales, "save_crm_deal", null, { title: "X", party_id: party, contact_id: c }), "RC008", /not at this customer/);
    await refused(call(sales, "save_crm_deal", null, { title: "X" }), "RC008", /customer/);
  });
});

describe("a quote", () => {
  const find = async (by: string, id: string) => (await list(by, "crm_quotes_for_me")).find((q) => q.id === id);
  const save = async (by: string, id: string | null, revises: string | null, more: object = {}, lines?: object[]) =>
    call(by, "save_crm_quote", id, revises, { subject: "White, 200 kg", party_id: party, valid_till: today(), ...more }, JSON.stringify(lines ?? [{ item_id: await makeItem("FG"), qty: "200", rate: "210.50", discount: "100", tax_pct: "18" }]));

  test("adds up, is changed only as a draft, and is then revised under the same number", async () => {
    const id = await save(sales, null, null, { discount: "10" });
    expect(await find(sales, id)).toMatchObject({ revision: 0, stage: "draft", amount: "42000.00", tax: "7560.00", total: "49550.00", business: "Ray Colors" });
    expect((await find(sales, id)).quote_no).toMatch(/^QT-\d{5}$/);
    const item = await makeItem("FG");
    await save(sales, id, null, {}, [{ item_id: item, qty: "10", rate: "100", tax_pct: "18" }, { item_id: item, qty: "5", rate: "10", tax_pct: "0" }]);
    expect(await find(sales, id)).toMatchObject({ amount: "1050.00", tax: "180.00", total: "1230.00" });
    await refused(save(sales, null, id), "RC008", /was sent/);
    await call(sales, "move_crm_quote", id, "sent", null);
    await refused(save(sales, id, null), "RC008", /revision/);
    await refused(owner.query("DELETE FROM crm_quote_lines WHERE quote_id = $1", [id]), "RC006");
    const next = await save(head, null, id);
    expect(await find(sales, next)).toMatchObject({ revision: 1, revises_id: id, stage: "draft", quote_no: (await find(sales, id)).quote_no });
    expect((await find(sales, id)).revised_by_id).toBe(next);
    await refused(save(sales, null, id), "RC008", /newer revision/);
    await refused(call(sales, "move_crm_quote", id, "won", null), "RC008", /newer revision/);
    await refused(call(sales, "move_crm_quote", next, "lost", null), "RC008", /Why it was lost/);
    await call(sales, "move_crm_quote", next, "won", null);
    await refused(save(sales, null, next), "RC008", /not won/);
    expect((await list(sales, "crm_timeline_for_me", "party", party)).some((a) => /^Quote QT-\d+ R1: won$/.test(a.subject))).toBe(true);
  });
  test("needs a customer, a finished product, kg and a rate, and only what belongs to that customer", async () => {
    const fg = await makeItem("FG"), other = await insert("INSERT INTO parties (name, state) VALUES ($1, 'Gujarat')", name("Else"));
    await refused(save(sales, null, null, { party_id: null }), "RC008", /customer/);
    await refused(save(sales, null, null, {}, []), "RC008", /at least one/);
    await refused(save(sales, null, null, {}, [{ item_id: await makeItem("RM"), qty: "1", rate: "1" }]), "RC008", /finished product/);
    await refused(save(sales, null, null, {}, [{ item_id: fg, qty: "0", rate: "1" }]), "RC008", /kg and its rate/);
    await refused(save(sales, null, null, {}, [{ item_id: fg, qty: "1", rate: "1", discount: "2" }]), "RC008", /more than its line/);
    await refused(save(sales, null, null, { discount: "1000000" }), "RC008", /more than the quote/);
    await refused(save(sales, null, null, { valid_till: "2020-01-01" }), "RC008", /today or later/);
    const deal = await call(sales, "save_crm_deal", null, { title: "X", party_id: other });
    await refused(save(sales, null, null, { deal_id: deal }), "RC008", /not this customer/);
    await refused(save(accounts, null, null), "RC007");
  });
});

test("an associate has its people, and Sales does not see another business's", async () => {
  const id = await call(sales, "save_crm_associate", null, { name: "Agent One", country: "Brazil", currency: "USD" });
  const c = await call(sales, "save_crm_associate_contact", null, id, { name: "A Person", mobile: "1" });
  await call(sales, "save_crm_associate_contact", c, id, { name: "A Person", mobile: "2", is_active: false });
  expect((await list(sales, "crm_associates_for_me")).find((s) => s.id === id)).toMatchObject({ business: "Ray Colors", people: [{ name: "A Person", mobile: "2", is_active: false }] });
  const nano = await insert("INSERT INTO crm_associates (name, business, owner_name) VALUES ('Nano Agent', 'Ray Nano', 'X')");
  expect((await list(mgmt, "crm_associates_for_me")).some((s) => s.id === nano)).toBe(true);
  expect((await list(head, "crm_associates_for_me")).some((s) => s.id === nano)).toBe(false);
  await refused(call(sales, "save_crm_associate", nano, { name: "Mine now" }), "RC008", /no such/);
  await refused(call(sales, "save_crm_associate_contact", null, nano, { name: "X" }), "RC008", /no such/);
});

test("a follow-up waits for its own person until it is done, once", async () => {
  const mine = await makeUser("SALES");
  const due = async (by: string) => (await list(by, "crm_waiting"))[0].due;
  await refused(call(sales, "add_crm_follow_up", "party", party, "Call", "2020-01-01", mine), "RC008", /today or a later/);
  const id = await call(sales, "add_crm_follow_up", "party", party, "Call", today(), mine);
  expect([await due(mine), await due(accounts)]).toEqual([1, 0]);
  await call(mine, "finish_crm_follow_up", id, "Ordered");
  await refused(call(mine, "finish_crm_follow_up", id, null), "RC008", /done already/);
  expect(await due(mine)).toBe(0);
});

describe("a campaign", () => {
  test("has the leads that name it, keeps them when it is renamed, and works out the cost of each", async () => {
    const fair = name("Fair"), next = name("Fair");
    const won = await call(sales, "save_crm_lead", null, { company: name("Met"), event: fair.toUpperCase() });
    await call(sales, "save_crm_lead", null, { company: name("Met"), event: fair });
    await call(sales, "save_crm_lead", null, { company: name("Met"), event: "Another" });
    await insert("INSERT INTO crm_leads (company, event, owner_id, business) VALUES ('Theirs', $1, $2, 'Darteno')", fair, mgmt);
    const id = await call(sales, "save_crm_campaign", null, { name: fair, type: "Exhibition", starts_on: "2026-02-05", ends_on: "2026-02-10", spent: "5000" });
    await call(sales, "make_crm_customer", won, null, "Gujarat", null);
    const mine = async () => (await list(sales, "crm_campaigns_for_me")).find((c) => c.id === id);
    expect(await mine()).toMatchObject({ status: "planned", leads: 2, spoken: 1, won: 1, per_lead: "2500.00" });
    await call(head, "save_crm_campaign", id, { name: next, type: "Exhibition", status: "done" });
    expect(await mine()).toMatchObject({ name: next, status: "done", leads: 2, spent: null, per_lead: null });
    expect((await row("SELECT count(*)::int AS n FROM crm_leads WHERE event = $1", fair)).n).toBe(1);   // Darteno's stays as it was
  });
  test("is not added twice, does not end before it starts, and is only for Sales", async () => {
    const fair = name("Fair");
    await call(sales, "save_crm_campaign", null, { name: fair, type: "Email" });
    await refused(call(sales, "save_crm_campaign", null, { name: fair.toUpperCase(), type: "Email" }), "RC008", /already a campaign/);
    await refused(call(sales, "save_crm_campaign", null, { name: name("Fair"), type: "Email", starts_on: "2026-02-05", ends_on: "2026-02-01" }), "RC008", /before it starts/);
    await refused(call(sales, "save_crm_campaign", "999999999", { name: name("Fair"), type: "Email" }), "RC008", /no such campaign/);
    await refused(call(purchase, "save_crm_campaign", null, { name: name("Fair"), type: "Email" }), "RC007");
  });
});

describe("a document", () => {
  const add = (by: string, on: string | null, id: string | null, file = "Price list.pdf", size = 5) => call(by, "add_crm_document", on, id, "Price list", "Price list", null, file, size);
  const part = (by: string, id: string, n: number, bytes: string) => as(by, async (c) => (await c.query("SELECT add_crm_document_part($1, $2, $3) AS v", [id, n, Buffer.from(bytes)])).rows[0].v);
  const file = async (by: string, id: string) => (await list(by, "crm_document_file", id))[0];
  const shows = async (by: string, id: string) => (await list(by, "crm_documents_for_me")).find((d) => d.id === id);

  test("shows once its last part is here, and comes back as it was", async () => {
    const id = await add(sales, "party", party);
    expect(await part(sales, id, 1, "abc")).toBe(false);
    expect(await shows(sales, id)).toBeUndefined();
    expect(await file(sales, id)).toBeUndefined();
    for (const [n, bytes] of [[1, "de"], [3, "de"], [2, "defg"], [2, ""]] as [number, string][]) await refused(part(sales, id, n, bytes), "RC008", /did not arrive whole/);
    await refused(part(head, id, 2, "de"), "RC008", /no such document/);
    expect(await part(sales, id, 2, "de")).toBe(true);
    expect(await shows(head, id)).toMatchObject({ party_id: party, account_id: party, size: 5, business: "Ray Colors" });
    expect((await file(head, id)).bytes.toString()).toBe("abcde");
    await refused(part(sales, id, 3, "f"), "RC008", /no such document/);
    await refused(file(purchase, id), "RC007");
  });
  test("is changed and taken away by who added it, the Sales Head or Management", async () => {
    const id = await add(head, null, null), other = await add(sales, null, null);
    await part(head, id, 1, "abcde");
    await part(sales, other, 1, "abcde");
    await refused(call(sales, "save_crm_document", id, "Mine now", "Other", null), "RC007");
    await refused(call(sales, "remove_crm_document", id), "RC007");
    await call(sales, "save_crm_document", other, "Prices 2027", "Price list", "From January");
    expect(await shows(sales, other)).toMatchObject({ name: "Prices 2027", note: "From January", file_name: "Price list.pdf", about: null });
    await call(head, "remove_crm_document", other);
    expect(await shows(sales, other)).toBeUndefined();
    expect(await file(sales, other)).toBeUndefined();
    await refused(call(sales, "remove_crm_document", other), "RC008", /no such document/);
  });
  test("is only a kind of file that is safe to pass on, up to 20 MB, on a record that is there", async () => {
    for (const f of ["virus.exe", "page.html", "drawing.svg", "macro.xlsm", "pdf"]) await refused(add(sales, null, null, f), "RC008", /cannot be kept/);
    await refused(add(sales, null, null, "big.zip", 20 * 1024 * 1024 + 1), "RC008", /larger than 20 MB/);
    await refused(add(sales, null, null, "none.txt", 0), "RC008", /empty/);
    await refused(add(sales, "deal", "999999999"), "RC008", /no such record/);
    await refused(add(sales, "somewhere", party), "RC008", /no such record/);
    await refused(add(purchase, null, null), "RC007");
  });
  test("about another business's customer is for Management only", async () => {
    const theirs = await insert("INSERT INTO parties (name, state, business) VALUES ($1, 'Goa', 'Darteno')", name("Mill"));
    await refused(add(sales, "party", theirs), "RC008", /no such record/);
    const id = await add(mgmt, "party", theirs);
    await part(mgmt, id, 1, "abcde");
    expect(await shows(mgmt, id)).toMatchObject({ business: "Darteno" });
    expect(await shows(sales, id)).toBeUndefined();
    expect(await file(sales, id)).toBeUndefined();
  });
  test("of a lead goes with it to the customer it becomes", async () => {
    const lead = await call(sales, "save_crm_lead", null, { company: name("Sheet") }), id = await add(sales, "lead", lead);
    await part(sales, id, 1, "abcde");
    const customer = await call(sales, "make_crm_customer", lead, null, "Gujarat", null);
    expect(await shows(sales, id)).toMatchObject({ lead_id: lead, account_id: customer });
  });
});

describe("the import from Zoho", () => {
  const when = "2026-03-01T10:00:00+05:30", o = { Owner: { id: "z1" }, Created_Time: when, Modified_Time: when };
  const data = {
    users: { z1: "Zoho Head", z9: "Zoho Outsider" }, team: { z1: "SALES_HEAD" },
    Accounts: [{ ...o, id: "a1", Account_Name: "Zoho  Films", GST_No: "27AAAAA0000A1Z5" }, { ...o, id: "a2", Account_Name: "typed Already", Billing_State: "Gujrat", Billing_City: "Surat" }],
    Products: [{ ...o, id: "p1", Product_Name: "ZTST 100", Product_Active: true }],
    Vendors: [{ ...o, id: "v1", Vendor_Name: "Zoho Pigments", LedgerMobile: "1", Phone: "2", State: "West Bangal" }],
    Leads: [{ ...o, id: "l1", Company: "Zoho Lead", First_Name: "A", Last_Name: "B", Lead_Status: "Contacted", Converted__s: true, Converted_Account: { id: "a1" } }],
    Contacts: [{ ...o, Owner: { id: "z9" }, id: "c1", Last_Name: "Buyer", Mobile: "3", Account_Name: { id: "a1", name: "Zoho Films" } }],
    Deals: [{ ...o, id: "d1", Deal_Name: "Red", Stage: "R&D Process", Amount: 10.5, Account_Name: { id: "a1" }, Contact_Name: { id: "c1" } }, { ...o, id: "d2", Deal_Name: "Blue", Stage: "Closed Lost", Reason_For_Loss__s: "Price", Account_Name: { id: "gone", name: "Elsewhere Ltd" } }],
    Calls: [{ ...o, id: "k1", What_Id: { id: "a1" }, Call_Type: "Inbound", Call_Duration: "01:05", Call_Start_Time: when }],
    Tasks: [{ ...o, id: "t1", What_Id: { id: "d1" }, Subject: "Send", Status: "Not Started", Due_Date: "2026-03-05" }, { ...o, id: "t2", What_Id: { id: "l1" }, Subject: "Old", Status: "Completed" }],
    Events: [], Sales_Orders: [],
    Quotes: [
      { ...o, id: "q2", Subject: "Mill R1", D_Quotation_Series_Number: "DQ 1", Revise_No: "1", Master_Quote: { id: "q1" }, Created_Time: "2026-03-02T10:00:00+05:30", Layout: { name: "Darteno" }, Account_Name: { id: "gone", name: "Elsewhere Ltd" }, Quote_Stage: "Delivered", Discount: 50,
        Quoted_Items: [{ id: "ql2", Product_Name: { id: "gone", name: "Mill" }, Quantity: 1, List_Price: 1000, Total_After_Discount: 1000, Tax: 180 }] },
      { ...o, Owner: { id: "z9" }, id: "q1", Subject: "Mill", D_Quotation_Series_Number: "DQ 1", Layout: { name: "Darteno" }, Account_Name: { id: "gone", name: "Elsewhere Ltd" }, Quote_Stage: "Delivered", Quoted_Items: [{ id: "ql1", Product_Name: { id: "gone", name: "Mill" }, List_Price: 1100 }] },
      { ...o, id: "q3", Subject: "Ours", Layout: { name: "Ray Colors" }, Account_Name: { id: "a1" }, Deal_Name: { id: "d1" }, Quote_Stage: "Draft", Tax_Rate: "18%", Quoted_Items: [{ id: "ql3", Product_Name: { id: "p1", name: "ZTST 100" }, Quantity: 100, List_Price: 450, Tax: 0 }] },
    ],
    Associates: [{ ...o, Owner: { id: "z9" }, id: "s1", Name: "Zoho Agent", business: "Ray Nano", Currency: "USD" }],
    Associates_Contact_Person: [{ ...o, id: "sc1", Name: "Zoho Agent Person", Mobile: "4", Company_Name: { id: "s1" } }],
    Notes: [{ ...o, id: "n1", Parent_Id: { id: "k1" }, Note_Content: "<p>One &amp; two</p><ul><li>three</li></ul>" }],
  };
  test("brings everything in once, linked, and keeps the originals", async () => {
    await insert("INSERT INTO parties (name, state) VALUES ('Typed Already', 'Goa')");
    const url = process.env.TEST_URL_OWNER!;
    await importZoho(url, data, { check: true });
    expect((await row("SELECT count(*)::int AS n FROM zoho_originals")).n).toBe(0);
    const first = await importZoho(url, data), again = await importZoho(url, data);
    const { Accounts, ...others } = first;
    expect(Accounts).toEqual({ read: 2, added: 1, there: 1 }); // one was typed in before
    expect(Object.values(others).every((c: any) => c.added === c.read)).toBe(true);
    expect(Object.values(again).every((c: any) => c.added === 0 && c.there === c.read)).toBe(true);
    expect(await one("SELECT name, state FROM parties WHERE zoho_id = 'a1'")).toEqual({ name: "Zoho Films", state: "Maharashtra" });
    expect(await one("SELECT name, state, city FROM parties WHERE zoho_id = 'a2'")).toEqual({ name: "Typed Already", state: "Goa", city: "Surat" });
    expect(await one("SELECT item_type, standard_pack_kg::text AS kg FROM items WHERE zoho_id = 'p1'")).toEqual({ item_type: "FG", kg: "25.000" });
    expect(await one("SELECT phone, other_phones, state FROM suppliers WHERE zoho_id = 'v1'")).toEqual({ phone: "1", other_phones: "2", state: "West Bengal" });
    expect(await row("SELECT l.status, p.name FROM crm_leads l JOIN parties p ON p.id = l.party_id WHERE l.zoho_id = 'l1'")).toEqual({ status: "won", name: "Zoho Films" });
    expect(await row("SELECT stage, company, lost_reason FROM crm_deals WHERE zoho_id = 'd2'")).toEqual({ stage: "lost", company: "Elsewhere Ltd", lost_reason: "Price" });
    const quotes = await list(mgmt, "crm_quotes_for_me"), of = (s: string) => quotes.find((q) => q.subject === s);
    expect(of("Mill R1")).toMatchObject({ business: "Darteno", quote_no: "DQ 1", revision: 1, revises_id: of("Mill").id, company: "Elsewhere Ltd", stage: "sent", total: "1130.00" });
    expect(of("Mill")).toMatchObject({ owner: "Zoho Outsider", revised_by_id: of("Mill R1").id, total: "0.00", quoted_on: "2026-03-01" });
    expect(of("Ours")).toMatchObject({ company: "Zoho Films", deal: "Red", total: "53100.00" });
    expect((await list(sales, "crm_quotes_for_me")).some((q) => q.business !== "Ray Colors")).toBe(false);
    expect(await list(sales, "crm_quote_lines_for_me", of("Mill").id)).toEqual([]);
    expect(await list(mgmt, "crm_quote_lines_for_me", of("Mill").id)).toHaveLength(1);
    await refused(call(mgmt, "move_crm_quote", of("Mill R1").id, "won", null), "RC008", /Darteno/);
    expect((await list(mgmt, "crm_associates_for_me")).find((s) => s.name === "Zoho Agent")).toMatchObject({ business: "Ray Nano", currency: "USD", people: [{ name: "Zoho Agent Person" }] });
    const p = (await row("SELECT id FROM parties WHERE zoho_id = 'a1'")).id;
    const story = await list(mgmt, "crm_timeline_for_me", "party", p);
    expect(story.map((a) => a.kind).sort()).toEqual(["call", "note", "task", "task"]);
    expect(story.find((a) => a.kind === "note")).toMatchObject({ body: "One & two\n- three", by_name: "Zoho Head" });
    expect(story.find((a) => a.kind === "call")).toMatchObject({ direction: "in", seconds: 65 });
    expect((await row("SELECT count(*)::int AS n FROM app_users u LEFT JOIN sign_in_accounts s ON s.user_id = u.id WHERE u.name LIKE 'Zoho %' AND s.user_id IS NULL")).n).toBe(1);
    expect((await row("SELECT record->>'Company' AS c FROM zoho_originals WHERE zoho_id = 'l1'")).c).toBe("Zoho Lead");
  });
  test("keeps the other businesses for Management, as they were in Zoho", async () => {
    const d = { ...o, Owner: { id: "z9" }, Layout: { name: "Darteno" } }, n = { ...o, Owner: { id: "z8" }, Layout: { name: "Ray Nano" } }, ours = { ...o, Layout: { name: "Ray colors" } };
    const none = Object.fromEntries(["Accounts", "Products", "Vendors", "Leads", "Contacts", "Deals", "Calls", "Tasks", "Events", "Sales_Orders", "Quotes", "Associates", "Associates_Contact_Person", "Notes"].map((k) => [k, []]));
    const by = { Modified_By: { id: "z9" } };
    const more = {
      ...none, users: { ...data.users, z8: "Nano Person" }, team: data.team, works_for: { z8: "Ray Nano" },
      // The same company, twice, and with the name of a party of ours. Ray Colors has a contact at the last one.
      Accounts: [{ ...d, id: "da1", Account_Name: "Zoho Films", GST_No: "wrong", Model: "Mill" }, { ...d, id: "da2", Account_Name: "Zoho Films" }, { ...d, id: "da3", Account_Name: "Shared Ltd" }],
      Products: [{ ...d, id: "dp1", Product_Name: "Mill X", Product_Code: "8479", Unit_Price: 90000, Tax: [{ value: "18 Tax - 18.0 %" }] }], Vendors: [{ ...n, id: "nv1", Vendor_Name: "Nano Supplier" }],
      Leads: [{ ...d, id: "dl1", Company: "Mill Buyer", Lead_Status: "Junk Lead", Multi_Select_2: ["Mill", "Press"], Email_Opt_Out: false }, { ...n, id: "nl1", Last_Name: "Only A Name" }],
      Contacts: [{ ...ours, id: "oc1", Last_Name: "Ours There", Account_Name: { id: "da3", name: "Shared Ltd" } }, { ...d, id: "dc1", Last_Name: "Theirs", Account_Name: { id: "da1" } }],
      Deals: [{ ...n, id: "nd1", Deal_Name: "Urea", Stage: "Legal Alignment", Account_Name: { id: "da1" } }],
      Sample_Products: [{ id: "sp1", Parent_Id: { id: "nd1" }, Product_Name: { name: "Gel" }, Quantity: 8, Unit: "ml" }],
      Quotes: [{ ...d, id: "dq1", Subject: "One mill", Account_Name: { id: "da1" }, Quote_Stage: "Delivered", Quoted_Items: [] }],
      Calls: [{ ...d, id: "dk1", What_Id: { id: "dq1" }, Call_Type: "Missed", Call_Start_Time: when }, { ...n, id: "nk1", Call_Type: "Outbound", Call_Start_Time: when }],
      Notes: [{ ...d, id: "dn1", Parent_Id: { id: "dl1" }, Note_Content: "10<sup>8</sup> ohm" }],
      Lead_History: [{ id: "h2", ...by, Full_Name: { id: "dl1" }, Lead_Status: "Junk Lead", Modified_Time: "2026-03-03T10:00:00+05:30" }, { id: "h1", ...by, Full_Name: { id: "dl1" }, Lead_Status: "New Inquiry", Modified_Time: when }],
      Deal_History: [{ id: "h3", ...by, Potential_Name: { id: "nd1" }, Stage: "Legal Alignment", Modified_Time: when, Amount: 66500 }],
      Attachments: [{ id: "f1", File_Name: "NDA.pdf", Size: "2048", Parent_Id: { id: "da1" }, Created_By: { id: "z9" }, Created_Time: when }],
    };
    const first = await importZoho(process.env.TEST_URL_OWNER!, more);
    expect(Object.values(first).every((c: any) => c.added === c.read)).toBe(true);

    const theirs = async (by: string, fn: string, ...args: unknown[]) => (await list(by, fn, ...args)).filter((r) => r.business !== "Ray Colors" && /^(da|dp|nv|dl|nl|dc|nd|dk|nk|dn|h|f)\d/.test(ids.get(`${fn}:${r.id}`) ?? ""));
    const ids = new Map<string, string>();
    for (const [fn, t] of [["crm_customers_for_me", "parties"], ["crm_leads_for_me", "crm_leads"], ["crm_contacts_for_me", "crm_contacts"], ["crm_deals_for_me", "crm_deals"], ["crm_products_for_me", "crm_products"], ["suppliers_for_me", "suppliers"], ["crm_activities_for_me", "crm_activities"], ["crm_timeline_for_me", "crm_activities"]])
      for (const r of (await owner.query(`SELECT id, zoho_id FROM ${t} WHERE zoho_id IS NOT NULL`)).rows) ids.set(`${fn}:${r.id}`, r.zoho_id);
    for (const [fn, n, ...args] of [["crm_customers_for_me", 2], ["crm_leads_for_me", 2], ["crm_contacts_for_me", 1], ["crm_deals_for_me", 1], ["crm_products_for_me", 1], ["suppliers_for_me", 1], ["crm_activities_for_me", 2, "call"]] as [string, number, ...unknown[]][]) {
      expect(await theirs(mgmt, fn, ...args), fn).toHaveLength(n);
      expect(await theirs(sales, fn, ...args), fn).toHaveLength(0);
    }
    const id = async (t: string, z: string) => (await row(`SELECT id FROM ${t} WHERE zoho_id = $1`, z)).id, lead = await id("crm_leads", "dl1"), films = await id("parties", "da1");
    expect((await list(mgmt, "crm_leads_for_me")).find((l) => l.id === lead)).toMatchObject({ business: "Darteno", status: "not_relevant", status_name: "Junk Lead", owner: "Zoho Outsider", touches: 1, extra: { "Product interest": "Mill, Press" } });
    expect((await list(mgmt, "crm_customers_for_me")).find((c) => c.id === films)).toMatchObject({ gstin: null, extra: { "GST number as written": "wrong", Model: "Mill", "Account Owner": "Zoho Outsider" } });
    expect((await list(mgmt, "crm_deals_for_me")).find((x) => x.title === "Urea")).toMatchObject({ business: "Ray Nano", stage: "quotation", stage_name: "Legal Alignment", extra: { Samples: "Gel, 8 ml" } });
    expect((await list(mgmt, "crm_timeline_for_me", "lead", lead)).map((a) => [a.kind, a.subject, a.body])).toEqual(expect.arrayContaining([["change", "New Inquiry → Junk Lead", null], ["note", null, "10^8 ohm"], ["change", "Started at New Inquiry", null]]));
    expect(await list(sales, "crm_timeline_for_me", "lead", lead)).toEqual([]);
    expect(await list(mgmt, "crm_timeline_for_me", "quote", await id("crm_quotes", "dq1"))).toMatchObject([{ kind: "call", business: "Darteno", company: "Zoho Films" }]);
    expect((await list(mgmt, "crm_timeline_for_me", "party", films)).map((a) => a.body)).toContain("NDA.pdf (2 KB)");
    // Ray Colors' contact is there, so that account is Ray Colors' too.
    expect((await list(sales, "crm_customers_for_me")).some((c) => c.name === "Shared Ltd")).toBe(true);

    // Sales and Purchase, which read these tables directly, do not find them; and nobody changes or uses them.
    const visible = (t: string) => as(mgmt, async (c) => (await c.query(`SELECT DISTINCT business FROM ${t}`)).rows);
    expect([await visible("parties"), await visible("suppliers")]).toEqual([[{ business: "Ray Colors" }], [{ business: "Ray Colors" }]]);
    for (const refusedOne of [
      () => call(mgmt, "set_crm_lead_status", lead, "contacted", null), () => call(mgmt, "make_crm_customer", lead, null, "Gujarat", null), () => call(mgmt, "log_crm_activity", "lead", lead, "note", "x", null, null, null, null),
      () => call(mgmt, "add_crm_follow_up", "party", films, "Call", today(), mgmt),
    ]) await refused(refusedOne(), "RC008", /Darteno/);
    await refused(call(sales, "save_crm_contact", null, { party_id: films, name: "X" }), "RC008", /no such customer/);
    await refused(call(sales, "create_sales_order", films, await makeItem("FG"), "100", null, null, null, null, null, null), "RC008", /no such customer/);
    // Our own lead can still become a customer of a name that only they had.
    const own = await call(sales, "save_crm_lead", null, { company: "Nano Supplier" });
    expect(await call(sales, "make_crm_customer", own, null, "Gujarat", null)).toBeTruthy();
  });
  test("puts downloaded files on their records, and keeps the rest as general documents", async () => {
    const url = process.env.TEST_URL_OWNER!, folder = fs.mkdtempSync(path.join(os.tmpdir(), "zoho-files-")), films = (await row("SELECT id FROM parties WHERE zoho_id = 'da1'")).id;
    const put = (file: string, bytes: string | Buffer) => { fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true }); fs.writeFileSync(path.join(folder, file), bytes); };
    const nda = Buffer.alloc(2048, 0xfe);
    put("NDA (1).pdf", nda); put("Price list.xlsx", "ours"); put("Darteno/Mill.pdf", "theirs"); put("Empty.pdf", ""); put("run.exe", "x");
    try {
      await importZohoFiles(url, folder, { check: true });
      expect((await row("SELECT count(*)::int AS n FROM crm_documents WHERE note = 'From Zoho'")).n).toBe(0);
      const first = await importZohoFiles(url, folder), again = await importZohoFiles(url, folder);
      expect(first).toMatchObject({ onRecords: ["NDA (1).pdf"], general: [path.join("Darteno", "Mill.pdf"), "Price list.xlsx"], there: [], missing: [] });
      expect(first.refused).toHaveLength(2);
      expect(again).toMatchObject({ onRecords: [], general: [] });
      expect(again.there).toHaveLength(3);
      const all = (await list(mgmt, "crm_documents_for_me")).filter((d) => d.note === "From Zoho"), of = all.find((d) => d.file_name === "NDA.pdf");
      expect(of).toMatchObject({ party_id: films, business: "Darteno", kind: "Agreement", size: 2048 });
      expect((await list(mgmt, "crm_document_file", of.id))[0].bytes.equals(nda)).toBe(true);
      expect((await list(sales, "crm_documents_for_me")).filter((d) => d.note === "From Zoho").map((d) => d.file_name)).toEqual(["Price list.xlsx"]);
      expect(await list(sales, "crm_document_file", of.id)).toEqual([]);
      fs.rmSync(path.join(folder, "NDA (1).pdf"));
      expect((await importZohoFiles(url, folder)).missing).toEqual(["NDA.pdf"]);
    } finally { fs.rmSync(folder, { recursive: true }); }
  });
  test("saves nothing when it meets something it does not know", async () => {
    const bad = { ...data, Accounts: [{ ...o, id: "a9", Account_Name: "Half Done" }], Leads: [{ ...o, id: "l9", Company: "X", Lead_Status: "Something new" }] };
    await expect(importZoho(process.env.TEST_URL_OWNER!, bad)).rejects.toThrow(/lead status/);
    expect(await row("SELECT 1 FROM parties WHERE name = 'Half Done'")).toBeUndefined();
  });
  test("reads states and HTML as they are written in Zoho", () => {
    expect([stateName("Vadodara"), stateName(null, "24AAAAA0000A1Z5"), stateName(null, null, "Nepal"), stateName(null, null, "India")]).toEqual(["Gujarat", "Gujarat", "Nepal", "Not known"]);
    expect(plainText("a<br>b &lt; 5 <b>c</b>")).toBe("a\nb < 5 c");
  });
});
