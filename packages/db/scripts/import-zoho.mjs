// Brings everything in Zoho CRM into the ERP, each record marked with its business: node packages/db/scripts/import-zoho.mjs <export.json> [--check]
// The export holds customers' details, so it is never kept in this repository.
// It is one transaction, and a record that is already here is left as it is but for its blanks, so it is safe to run again.
// --check does everything and then undoes it. docs/crm-design.md says what goes where.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { required } from "./env.mjs";

const GSTIN = /^[0-9]{2}[0-9A-Z]{13}$/;
const GST_STATES = {
  "01": "Jammu & Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh",
  10: "Bihar", 11: "Sikkim", 12: "Arunachal Pradesh", 13: "Nagaland", 14: "Manipur", 15: "Mizoram", 16: "Tripura", 17: "Meghalaya", 18: "Assam", 19: "West Bengal", 20: "Jharkhand",
  21: "Odisha", 22: "Chhattisgarh", 23: "Madhya Pradesh", 24: "Gujarat", 26: "Dadra & Nagar Haveli and Daman & Diu", 27: "Maharashtra", 29: "Karnataka", 30: "Goa", 31: "Lakshadweep",
  32: "Kerala", 33: "Tamil Nadu", 34: "Puducherry", 35: "Andaman & Nicobar", 36: "Telangana", 37: "Andhra Pradesh", 38: "Ladakh",
};
const SPELT = {
  gujrat: "Gujarat", vadodara: "Gujarat", madhyapradesh: "Madhya Pradesh", uttarpradesh: "Uttar Pradesh", "west bangal": "West Bengal",
  "dadara nagar": "Dadra & Nagar Haveli and Daman & Diu", daman: "Dadra & Nagar Haveli and Daman & Diu",
};
const OURS = "Ray Colors", BUSINESS = { "ray colors": OURS, "ray color": OURS, darteno: "Darteno", "ray nano": "Ray Nano" };
const LEAD_STATUS = { "New Inquiry": "new", Contacted: "contacted", "Lead Won": "won", "Closed Won": "won", "Non relevant": "not_relevant" };
const STAGE = { "Inquiry Received": "inquiry", "R&D Process": "rnd", "Trial Sample Sent": "trial", Quotation: "quotation", "Closed Won": "won", "Closed Lost": "lost" };
// The other businesses have steps of their own. Each is put with the nearest of ours and keeps its name beside it.
const THEIR_STATUS = {
  ...LEAD_STATUS, New: "new", "Information Shared": "contacted", "Meeting Scheduled": "contacted", "On Hold": "contacted", Relavant: "contacted", "Purchase Order Received": "won", "Converted to Deal": "won",
  "Junk Lead": "not_relevant", "Junk/Spam Lead": "not_relevant", Lost: "not_relevant", "Lost lead": "not_relevant",
};
const THEIR_STAGE = {
  ...STAGE, "Follow- Up": "quotation", "Final Negotiation": "quotation", "Follow up after meeting": "inquiry", "Initial Discussion": "inquiry", "On Hold": "inquiry", "Technical Evaluation / Agricultural Protocols": "trial",
  "Sample / Pilot Order": "trial", "Commercial Discussion / Quotation Shared": "quotation", "Legal Alignment": "quotation", Dispatch: "quotation",
};
const QUOTE_STAGE = { Draft: "draft", Delivered: "sent", Negotiation: "negotiation", "Closed Won": "won", "Closed Lost": "lost" };

const clean = (v) => { const t = v == null ? "" : String(v).replace(/[ \t\u00a0]+/g, " ").trim(); return ["", "-", "-None-"].includes(t) ? null : t; };
const oneLine = (v) => clean(clean(v || null)?.replace(/\s+/g, " "));
const list = (v) => (Array.isArray(v) ? clean(v.join(", ")) : clean(v));
const join = (...v) => clean([...new Set(v.map(oneLine).filter(Boolean))].join(", "));
const gst = (v) => { const g = clean(v)?.toUpperCase(); return g && GSTIN.test(g) ? g : null; };
const known = (map, v, what) => { if (!(v in map)) throw new Error(`Zoho has a ${what} this import does not know: ${v}`); return map[v]; };
const ENTITIES = { amp: "&", lt: "<", gt: ">", nbsp: " ", quot: '"', "#39": "'", apos: "'" };
/** Zoho keeps some notes as HTML. */
export const plainText = (v) => clean(v?.replace(/<sup[^>]*>(\d+)<\/sup>/gi, "^$1").replace(/<li[^>]*>/gi, "\n- ").replace(/<br[^>]*>|<\/p>|<\/div>|<\/[ou]l>/gi, "\n").replace(/<\/?[a-z][^>]*>/gi, "")
  .replace(/&(#?\w+);/g, (all, e) => ENTITIES[e.toLowerCase()] ?? all).replace(/[ \t\u00a0]*\n\s*/g, "\n"));
export const stateName = (state, gstin, country) => {
  const s = oneLine(state);
  if (s) return SPELT[s.toLowerCase()] ?? s;
  if (gstin) return GST_STATES[gstin.slice(0, 2)] ?? "Not known";
  return country && country !== "India" ? country : "Not known";
};
/** What Zoho keeps for itself, or that is worked out from the rest. */
const ZOHO_ONLY = /^(id|Owner|Layout|Modified_\w+|Created_\w+|Converted_\w+|Exchange_Rate|Taxable|Pipeline|Expected_Revenue|Price_in_Words|\$.*)$/;
const LABEL = { Multi_Select_2: "Product interest", Product_Interest1: "Product interest", Category1: "Category", GST_No: "GST number as written", Party_GSTIN: "GST number as written", Asst_Phone: "Assistant's phone", Segement: "Segment", Mobile_2: "Second mobile" };
const shown = (v) => (Array.isArray(v) ? clean(v.map(shown).filter(Boolean).join(", ")) : typeof v === "object" ? clean(v?.name ?? v?.value) : v === true ? "Yes" : v === false ? null : plainText(String(v)));
/** By its name in Zoho, each field that has no place of its own here. */
function extraOf(r, used) {
  const out = {};
  for (const [k, v] of Object.entries(r)) {
    if (used.has(k) || ZOHO_ONLY.test(k) || v == null || (k === "Currency" && v === "INR")) continue;
    const text = shown(v);
    if (text) out[LABEL[k] ?? k.replace(/__s$/, "").replaceAll("_", " ")] = text;
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
}
const fields = (names) => new Set(names.split(" "));
const USED = {
  Accounts: fields("Account_Name Billing_State Billing_City Phone Phone_2 Phone_3 Mobile_No_2 Billing_Flat_House_No_Building_Apartment_Name Billing_Street Billing_Code Billing_Country PAN_No Website Shipping_Flat_House_No_Building_Apartment_Name Shipping_Street Shipping_City Shipping_State Shipping_Code Shipping_Country Industries Industry VIP_Customer Description Further_Line_of_Action"),
  Products: fields("Product_Name Product_Active Product_Code Product_Category Unit_Price Tax"),
  Vendors: fields("Vendor_Name IncometaxNumber Ledger_Contact_Name LedgerMobile Phone Contact Phone_No Email Flat_House_No_Building_Apartment_Name Street City State Country Zip_Code"),
  Leads: fields("Company First_Name Last_Name Designation Email Secondary_Email Phone Mobile Phone_2 Phone_3 Mobile_No_2 Website Lead_Source Event_Name Lead_Category Application_Category Industries VIP_Customer Priority_Temporary Sales_Person_Temporary Street City State Country Zip_Code Pan_Card_No Description Lead_Status"),
  Contacts: fields("Account_Name First_Name Last_Name Title Email Secondary_Email Phone Mobile Other_Phone Phone_2 Phone_3 Mobile_No_2 Contact_Type Segement Mailing_Flat_House_No_Building_Apartment_Name Mailing_Street Mailing_City Mailing_State Mailing_Country Mailing_Zip Description"),
  Deals: fields("Deal_Name Account_Name Contact_Name Contact_Phone Stage Amount Type Probability Closing_Date Lead_Source Reason_For_Loss__s Description"),
};
const seconds = (v) => { const p = /^(?:(\d+):)?(\d+):(\d+)$/.exec(v ?? ""); return p ? Number(p[1] ?? 0) * 3600 + Number(p[2]) * 60 + Number(p[3]) : null; };

export async function importZoho(url, data, { check = false } = {}) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  const count = {};
  const tables = { parties: new Map(), items: new Map(), suppliers: new Map(), crm_leads: new Map(), crm_contacts: new Map(), crm_deals: new Map(), crm_activities: new Map(), crm_quotes: new Map(), crm_quote_lines: new Map(), crm_associates: new Map(), crm_associate_contacts: new Map(), crm_products: new Map() };
  /** Adds a row unless its Zoho record is here already, and keeps the original as it was. fill names what is written into a row that is here but has it blank. */
  async function add(table, module, r, row, fill = []) {
    const was = await c.query(`SELECT id FROM ${table} WHERE zoho_id = $1`, [r.id]);
    let id = was.rows[0]?.id;
    count[module] ??= { read: 0, added: 0, there: 0 };
    count[module].read++;
    const cols = Object.keys(row), values = Object.values(row);
    if (id) count[module].there++;
    const blanks = adopted.has(r.id) ? cols : fill.filter((k) => row[k] != null);
    if (id && blanks.length) await c.query(`UPDATE ${table} SET ${blanks.map((k, i) => `${k} = coalesce(${k}, $${i + 1})`).join(", ")} WHERE id = $${blanks.length + 1} AND num_nulls(${blanks.join(", ")}) > 0`, [...blanks.map((k) => row[k]), id]);
    if (!id) {
      id = (await c.query(`INSERT INTO ${table} (${cols.join(", ")}, zoho_id) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}, $${cols.length + 1}) RETURNING id`, [...values, r.id])).rows[0].id;
      count[module].added++;
    }
    await keep(module, r);
    tables[table].set(r.id, id);
  }
  const keep = (module, r) => c.query("INSERT INTO zoho_originals (zoho_id, module, record) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [r.id, module, JSON.stringify(r)]);
  /** A master that was typed into the ERP before the import keeps what it says. It gets the Zoho id, and Zoho fills its blanks. */
  const adopted = new Set();
  const adopt = async (table, column, name, zohoId) => (await c.query(`UPDATE ${table} SET zoho_id = $2 WHERE lower(${column}) = lower($1) AND zoho_id IS NULL AND NOT EXISTS (SELECT 1 FROM ${table} WHERE zoho_id = $2)`, [name, zohoId])).rowCount && adopted.add(zohoId);
  const get = (table, ref) => (ref ? (tables[table].get(ref.id) ?? null) : null);

  try {
    await c.query("BEGIN");
    // The Ray Colors team in Zoho becomes people in Sales, without a sign-in. What someone else owned goes to the first of them.
    const people = new Map();
    for (const [id, position] of Object.entries(data.team)) {
      const name = known(data.users, id, "user");
      const has = await c.query("SELECT id FROM app_users WHERE lower(name) = lower($1) ORDER BY id LIMIT 1", [name]);
      people.set(id, has.rows[0]?.id ?? (await c.query("INSERT INTO app_users (name, position_id) SELECT $1, id FROM positions WHERE position_code = $2 RETURNING id", [name, position])).rows[0].id);
    }
    const ownerOf = (r) => people.get(r.Owner.id) ?? people.values().next().value;
    const nameOf = (o) => known(data.users, o.id, "user");
    // Ray Colors' contacts and deals name a few accounts and people that Zoho files under another business. Those are Ray Colors' too.
    const shared = new Set(), layout = (r) => (r.Layout ? known(BUSINESS, r.Layout.name.toLowerCase(), "business") : OURS);
    for (const r of [...data.Leads, ...data.Deals, ...data.Contacts]) if (layout(r) === OURS) for (const x of [r.Account_Name, r.Contact_Name, r.Converted_Account]) if (x) shared.add(x.id);
    for (const r of data.Contacts) if (shared.has(r.id) && r.Account_Name) shared.add(r.Account_Name.id);
    const businessOf = (r) => (shared.has(r.id) ? OURS : layout(r));
    const own = (r) => (businessOf(r) === OURS ? { business: OURS, owner_id: ownerOf(r) } : { business: businessOf(r), owner_id: null, owner_name: nameOf(r.Owner) });
    /** GSTINs that are not written right stay readable among the extra fields. */
    const extra = (module, r, more = {}) => {
      const used = new Set(USED[module]);
      if (gst(r.GST_No ?? r.Party_GSTIN)) used.add("GST_No").add("Party_GSTIN");
      return extraOf({ ...r, ...more }, used);
    };
    const contactsOf = Map.groupBy(data.Contacts.filter((r) => r.Account_Name), (r) => r.Account_Name.id);
    const personOf = (r) => oneLine(`${r.First_Name ?? ""} ${r.Last_Name ?? ""}`);

    for (const r of data.Accounts) {
      const name = oneLine(r.Account_Name), gstin = gst(r.GST_No), only = contactsOf.get(r.id)?.length === 1 ? contactsOf.get(r.id)[0] : null;
      const country = oneLine(r.Billing_Country);
      if (businessOf(r) === OURS) await adopt("parties", "name", name, r.id);
      await add("parties", "Accounts", r, {
        name, gstin, state: stateName(r.Billing_State, gstin, country), city: oneLine(r.Billing_City), contact_name: only ? personOf(only) : null,
        phone: oneLine(r.Phone ?? only?.Phone ?? only?.Mobile), other_phones: join(r.Phone_2, r.Phone_3, r.Mobile_No_2), address: join(r.Billing_Flat_House_No_Building_Apartment_Name, r.Billing_Street),
        pincode: oneLine(r.Billing_Code), country, pan: oneLine(r.PAN_No), website: oneLine(r.Website),
        ship_to: join(r.Shipping_Flat_House_No_Building_Apartment_Name, r.Shipping_Street, r.Shipping_City, r.Shipping_State, r.Shipping_Code, r.Shipping_Country),
        industry: join(list(r.Industries), r.Industry), vip: oneLine(r.VIP_Customer), notes: clean([plainText(r.Description), plainText(r.Further_Line_of_Action)].filter(Boolean).join("\n")),
        business: businessOf(r), extra: extra("Accounts", r, businessOf(r) === OURS ? {} : { Account_Owner: nameOf(r.Owner) }),
      }, ["extra"]);
    }
    // Products are finished goods, known by their code. Zoho has no name or pack for them: 25 kg is the usual bag.
    // Those of the other businesses are machines and fertilisers, which Store does not keep.
    for (const r of data.Products) {
      const code = oneLine(r.Product_Name);
      if (businessOf(r) !== OURS) {
        await add("crm_products", "Products", r, {
          business: businessOf(r), name: code, hsn: oneLine(r.Product_Code), category: oneLine(r.Product_Category), price: r.Unit_Price ?? null, tax_pct: r.Tax?.length ? parseFloat(r.Tax[0].value.split("-").at(-1)) : null,
          is_active: r.Product_Active !== false, owner_name: nameOf(r.Owner), extra: extra("Products", r),
        });
        continue;
      }
      await adopt("items", "item_code", code, r.id);
      await add("items", "Products", r, { item_code: code, item_name: code, item_type: "FG", standard_pack_kg: "25", is_active: r.Product_Active !== false });
    }
    for (const r of data.Vendors) {
      const name = oneLine(r.Vendor_Name), gstin = gst(r.Party_GSTIN), state = stateName(r.State, gstin, oneLine(r.Country));
      if (businessOf(r) === OURS) await adopt("suppliers", "name", name, r.id);
      await add("suppliers", "Vendors", r, {
        name, gstin, pan: oneLine(r.IncometaxNumber), contact_name: oneLine(r.Ledger_Contact_Name), phone: oneLine(r.LedgerMobile ?? r.Phone ?? r.Contact ?? r.Phone_No),
        other_phones: join(...[r.Phone, r.Contact, r.Phone_No].filter((p) => oneLine(p) !== oneLine(r.LedgerMobile ?? r.Phone ?? r.Contact ?? r.Phone_No))), email: oneLine(r.Email),
        address: join(r.Flat_House_No_Building_Apartment_Name, r.Street), city: oneLine(r.City), state: state === "Not known" ? null : state, country: oneLine(r.Country), pincode: oneLine(r.Zip_Code),
        business: businessOf(r), extra: extra("Vendors", r),
      }, ["extra"]);
    }
    for (const r of data.Leads) {
      const person = personOf(r), ours = businessOf(r) === OURS, status = !ours && !r.Lead_Status ? "new" : known(ours ? LEAD_STATUS : THEIR_STATUS, r.Lead_Status, "lead status");
      await add("crm_leads", "Leads", r, {
        company: oneLine(r.Company) ?? person, person, designation: oneLine(r.Designation), email: oneLine(r.Email), email_2: oneLine(r.Secondary_Email), phone: oneLine(r.Phone), mobile: oneLine(r.Mobile),
        other_phones: join(r.Phone_2, r.Phone_3, r.Mobile_No_2), website: oneLine(r.Website), source: oneLine(r.Lead_Source), event: oneLine(r.Event_Name), category: clean(r.Lead_Category)?.toLowerCase() ?? null,
        application: oneLine(r.Application_Category), industry: list(r.Industries), vip: oneLine(r.VIP_Customer), priority: oneLine(r.Priority_Temporary), handled_by: oneLine(r.Sales_Person_Temporary),
        address: oneLine(r.Street), city: oneLine(r.City), state: oneLine(r.State) && stateName(r.State), country: oneLine(r.Country), pincode: oneLine(r.Zip_Code), gstin: gst(r.GST_No), pan: oneLine(r.Pan_Card_No),
        requirement: plainText(r.Description), status: r.Converted__s && status !== "not_relevant" ? "won" : status, party_id: get("parties", r.Converted_Account),
        ...own(r), status_name: ours ? null : oneLine(r.Lead_Status), extra: extra("Leads", r), created_at: r.Created_Time, updated_at: r.Modified_Time,
      }, ["extra", "party_id"]);
    }
    for (const r of data.Contacts) {
      const party = get("parties", r.Account_Name);
      await add("crm_contacts", "Contacts", r, {
        party_id: party, company: party ? null : oneLine(r.Account_Name?.name), name: personOf(r), designation: oneLine(r.Title), email: oneLine(r.Email), email_2: oneLine(r.Secondary_Email),
        phone: oneLine(r.Phone), mobile: oneLine(r.Mobile), other_phones: join(r.Other_Phone, r.Phone_2, r.Phone_3, r.Mobile_No_2), market: oneLine(r.Contact_Type), segment: oneLine(r.Segement),
        address: join(r.Mailing_Flat_House_No_Building_Apartment_Name, r.Mailing_Street), city: oneLine(r.Mailing_City), state: oneLine(r.Mailing_State) && stateName(r.Mailing_State),
        country: oneLine(r.Mailing_Country), pincode: oneLine(r.Mailing_Zip), notes: plainText(r.Description), ...own(r), extra: extra("Contacts", r), created_at: r.Created_Time,
      }, ["extra", "party_id"]);
    }
    const samples = Map.groupBy(data.Sample_Products ?? [], (r) => r.Parent_Id.id);
    for (const r of data.Deals) {
      const party = get("parties", r.Account_Name), ours = businessOf(r) === OURS;
      const sample = samples.get(r.id)?.map((l) => `${l.Product_Name.name}, ${l.Quantity} ${l.Unit}`);
      for (const l of samples.get(r.id) ?? []) await keep("Sample_Products", l);
      await add("crm_deals", "Deals", r, {
        title: oneLine(r.Deal_Name), party_id: party, company: party ? null : oneLine(r.Account_Name?.name) ?? "Not known", contact_id: get("crm_contacts", r.Contact_Name), stage: known(ours ? STAGE : THEIR_STAGE, r.Stage, "deal stage"),
        amount: r.Amount ?? null, is_new: r.Type ? r.Type === "New Business" : null, probability: r.Probability ?? null, closes_on: r.Closing_Date ?? null, source: oneLine(r.Lead_Source),
        lost_reason: oneLine(r.Reason_For_Loss__s), details: plainText(r.Description), ...own(r), stage_name: ours ? null : oneLine(r.Stage), extra: extra("Deals", r, sample && { Samples: sample }), created_at: r.Created_Time, updated_at: r.Modified_Time,
      }, ["extra", "party_id", "contact_id"]);
    }
    // Quotes, each marked with its business. A customer, contact or deal that is no longer in Zoho is written by its name.
    const ownBy = (r) => ({ owner_id: people.get(r.Owner.id) ?? null, owner_name: nameOf(r.Owner), created_at: r.Created_Time });
    for (const r of (data.Quotes ?? []).toSorted((a, b) => a.Created_Time.localeCompare(b.Created_Time))) {
      const party = get("parties", r.Account_Name), contact = get("crm_contacts", r.Contact_Name), deal = get("crm_deals", r.Deal_Name);
      await add("crm_quotes", "Quotes", r, {
        quote_no: oneLine(r.D_Quotation_Series_Number ?? r.Quotation_Series_Number), revision: Number(r.Revise_No ?? 0), revises_id: get("crm_quotes", r.Master_Quote), business: layout(r), subject: oneLine(r.Subject),
        party_id: party, company: party ? null : oneLine(r.Account_Name?.name) ?? "Not known", contact_id: contact, contact_name: contact ? null : oneLine(r.Contact_Name?.name), contact_phone: oneLine(r.Contact_Phone_Number),
        contact_email: oneLine(r.Contact_Email), deal_id: deal, deal_title: deal ? null : oneLine(r.Deal_Name?.name), stage: known(QUOTE_STAGE, r.Quote_Stage, "quote stage"),
        quoted_on: r.Quotation_Date ?? r.Creation_Date ?? r.Created_Time.slice(0, 10), valid_till: r.Valid_Till ?? null, address: join(r.Billing_Street, r.Billing_City, r.Billing_State, r.Billing_Code, r.Billing_Country),
        terms: plainText([r.Terms_and_Conditions, r.Description].filter(Boolean).join("\n")), discount: r.Discount ?? 0, updated_at: r.Modified_Time, ...ownBy(r),
      }, ["party_id", "contact_id", "deal_id"]);
      // Zoho gives each line's tax in rupees. Ray Colors' page has it once, as a rate for the whole quote.
      for (const [i, l] of r.Quoted_Items.entries()) {
        const taxed = l.Tax && l.Total_After_Discount ? Math.round((l.Tax / l.Total_After_Discount) * 1e4) / 100 : parseFloat(r.Tax_Rate ?? 0);
        await add("crm_quote_lines", "Quoted_Items", l, {
          quote_id: tables.crm_quotes.get(r.id), line_no: i + 1, item_id: get("items", l.Product_Name), product: oneLine(l.Product_Name.name), description: plainText(l.Description), hsn: oneLine(l.HSN_Code),
          qty: l.Quantity ?? 0, rate: l.List_Price ?? 0, discount: l.Discount ?? 0, tax_pct: taxed,
        });
      }
    }

    // What an activity hangs on. Zoho's What is a lead, an account or a deal; its Who is a contact.
    const links = (r) => ({ lead_id: get("crm_leads", r.What_Id) ?? get("crm_leads", r.Who_Id), party_id: get("parties", r.What_Id), deal_id: get("crm_deals", r.What_Id), contact_id: get("crm_contacts", r.Who_Id), quote_id: get("crm_quotes", r.What_Id) });
    const on = new Map();
    const act = async (module, r, row, link = links(r), fill = []) => {
      on.set(r.id, link);
      await add("crm_activities", module, r, {
        ...link, by_id: people.get(r.Owner.id) ?? null, by_name: nameOf(r.Owner), ...row,
        // About nothing at all: it belongs to the business its owner works for.
        ...(Object.values(link).some(Boolean) ? {} : { business: known(data.works_for ?? {}, r.Owner.id, "business for the owner of an activity about nothing") }),
      }, fill);
    };
    for (const r of data.Calls) {
      await act("Calls", r, {
        kind: "call", subject: oneLine(r.Subject), body: plainText([r.Call_Agenda, r.Description, r.Call_Purpose && `Purpose: ${r.Call_Purpose}`, r.Follow_Up_Date && `Follow up on ${r.Follow_Up_Date}`].filter(Boolean).join("\n")), direction: known({ Inbound: "in", Outbound: "out", Missed: "missed" }, r.Call_Type, "call type"),
        outcome: oneLine(r.Call_Result) ?? (r.Outgoing_Call_Status === "Completed" ? null : oneLine(r.Outgoing_Call_Status)), seconds: seconds(r.Call_Duration), happened_at: r.Call_Start_Time,
      }, links(r), ["body", "outcome"]);
    }
    for (const r of data.Tasks) {
      const done = r.Status === "Completed";
      await act("Tasks", r, {
        kind: "task", subject: oneLine(r.Subject), body: plainText([r.Description, r.Next_Follow_Up_Date && `Next follow-up on ${r.Next_Follow_Up_Date}`].filter(Boolean).join("\n")), due_on: r.Due_Date ?? null, priority: oneLine(r.Priority), happened_at: r.Created_Time,
        done_at: done ? (r.Closed_Time ?? r.Modified_Time) : null, outcome: done || r.Status === "Not Started" ? null : oneLine(r.Status),
      }, links(r), ["body"]);
    }
    for (const r of data.Events) await act("Events", r, { kind: "meeting", subject: oneLine(r.Event_Title), body: plainText([r.Venue, r.Description].filter(Boolean).join("\n")), happened_at: r.Start_DateTime });
    for (const r of data.Notes) {
      const p = r.Parent_Id, about = tables.crm_activities.get(p.id) ?? null;
      const link = about ? on.get(p.id) : { lead_id: get("crm_leads", p), party_id: get("parties", p), deal_id: get("crm_deals", p), contact_id: get("crm_contacts", p), quote_id: get("crm_quotes", p) };
      await act("Notes", r, { kind: "note", about_id: about, subject: oneLine(r.Note_Title), body: plainText(r.Note_Content), happened_at: r.Created_Time }, link);
    }
    // Every step of each lead and deal: when, by whom, and from what to what.
    for (const [module, rows, of, step, table, link] of [["Lead_History", data.Lead_History, "Full_Name", "Lead_Status", "crm_leads", "lead_id"], ["Deal_History", data.Deal_History, "Potential_Name", "Stage", "crm_deals", "deal_id"]]) {
      for (const steps of Map.groupBy(rows ?? [], (r) => r[of].id).values()) {
        steps.sort((a, b) => a.Modified_Time.localeCompare(b.Modified_Time) || a.id.localeCompare(b.id));
        for (const [i, r] of steps.entries()) {
          await add("crm_activities", module, r, {
            [link]: tables[table].get(r[of].id), kind: "change", subject: i ? `${steps[i - 1][step]} → ${r[step]}` : `Started at ${r[step]}`, happened_at: r.Modified_Time, by_id: people.get(r.Modified_By.id) ?? null, by_name: nameOf(r.Modified_By),
            body: module === "Deal_History" ? join(r.Amount && `Worth ₹${Number(r.Amount).toLocaleString("en-IN")}`, r.Probability != null && `${r.Probability}% likely`, r.Closing_Date && `expected by ${r.Closing_Date.split("-").reverse().join("-")}`) : null,
          }, ["body"]);
        }
      }
    }
    // Zoho does not hand over the files themselves, so each is named on its record.
    for (const r of data.Attachments ?? []) {
      const p = r.Parent_Id;
      await act("Attachments", { ...r, Owner: r.Created_By }, { kind: "note", about_id: tables.crm_activities.get(p.id) ?? null, subject: "File in Zoho", body: `${r.File_Name} (${Math.max(1, Math.round(r.Size / 1024))} KB)`, happened_at: r.Created_Time },
        on.get(p.id) ?? { lead_id: get("crm_leads", p), party_id: get("parties", p), deal_id: get("crm_deals", p), contact_id: get("crm_contacts", p), quote_id: get("crm_quotes", p) });
    }
    // An old order is written on its deal, not booked: booking it would ask Store for the goods.
    for (const r of data.Sales_Orders ?? []) {
      const lines = r.Ordered_Items.map((l) => `${l.Quantity} kg of ${l.Product_Name.name} at ₹${l.List_Price}`).join("; ");
      await act("Sales_Orders", r, { kind: "note", subject: "Zoho sales order", body: `${lines}. PO ${r.Purchase_Order}. Total ₹${r.Grand_Total}. Status in Zoho: ${r.Status}.`, happened_at: r.Created_Time },
        { lead_id: null, party_id: null, deal_id: get("crm_deals", r.Deal_Name), contact_id: get("crm_contacts", r.Contact_Name) });
    }
    for (const r of data.Associates ?? []) await add("crm_associates", "Associates", r, { name: oneLine(r.Name), business: r.business, currency: r.Currency ?? "INR", email: oneLine(r.Email), ...ownBy(r) });
    for (const r of data.Associates_Contact_Person ?? []) {
      await add("crm_associate_contacts", "Associates_Contact_Person", r, { associate_id: get("crm_associates", r.Company_Name), name: oneLine(r.Name), mobile: oneLine(r.Mobile), email: oneLine(r.Email), created_at: r.Created_Time });
    }
    await c.query(check ? "ROLLBACK" : "COMMIT");
    return count;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    await c.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2], check = process.argv.includes("--check");
  if (!file || file.startsWith("--")) { console.error("Give the export file: node packages/db/scripts/import-zoho.mjs <export.json> [--check]"); process.exit(1); }
  try {
    console.table(await importZoho(required("DATABASE_URL_OWNER"), JSON.parse(fs.readFileSync(file, "utf8")), { check }));
    console.log(check ? "Checked. Nothing was saved." : "Imported.");
  } catch (e) {
    console.error(`Nothing was imported. ${e.message}${e.detail ? ` (${e.detail})` : ""}`);
    process.exit(1);
  }
}
