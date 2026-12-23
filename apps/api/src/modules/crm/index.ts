// What came from Zoho CRM: leads, deals, contacts, quotes, associates and everything said to them (docs/crm-design.md).
// The web shows it in Sales, Sales Process, Activities and Masters.
// Customers' details are for Sales and Management only, so every list is personal: the database refuses the rest.
import { z } from "zod";
import { action, id, kg, optDate, optId, optText, text, type ApiModule } from "../../module.ts";

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : (v ?? null));
const long = z.string().trim().min(1, "This is mandatory").max(4000);
const optLong = z.preprocess(blankToNull, z.string().trim().max(4000).nullable());
const optMoney = z.preprocess(blankToNull, z.string().trim().regex(/^\d{1,12}(\.\d{1,2})?$/, "Enter rupees with at most 2 decimals").nullable());
const optGstin = z.preprocess((v) => (typeof v === "string" ? v.trim().toUpperCase() || null : (v ?? null)),
  z.string().regex(/^[0-9]{2}[0-9A-Z]{13}$/, "A GSTIN is 15 letters and digits, starting with the 2-digit state code").nullable());
const on = z.enum(["lead", "party", "contact", "deal"]);
const money = z.string().trim().regex(/^\d{1,12}(\.\d{1,2})?$/, "Enter rupees with at most 2 decimals");
const currency = z.enum(["INR", "USD"]);

const personal = (sql: string, ...params: string[]) => ({ personal: true as const, sql, params });

export const crm: ApiModule = {
  code: "crm",
  actions: {
    "save-lead": action(
      z.object({
        id: optId, company: text, person: optText, designation: optText, email: optText, phone: optText, mobile: optText, website: optText, source: optText, event: optText,
        category: z.preprocess(blankToNull, z.enum(["hot", "warm", "cold"]).nullable()), application: optText, industry: optText, address: optText, city: optText, state: optText,
        country: optText, pincode: optText, gstin: optGstin, requirement: optLong, ownerId: optId,
      }),
      "SELECT save_crm_lead($1, $2) AS result",
      ({ id: lead, ownerId, ...i }) => [lead, { ...i, owner_id: ownerId }],
    ),
    "lead-status": action(z.object({ id, status: text, note: optLong }), "SELECT set_crm_lead_status($1, $2, $3) AS result", (i) => [i.id, i.status, i.note]),
    "make-customer": action(
      z.object({ id, partyId: optId, state: optText, dealTitle: optText }),
      "SELECT make_crm_customer($1, $2, $3, $4) AS result",
      (i) => [i.id, i.partyId, i.state, i.dealTitle],
    ),
    "save-contact": action(
      z.object({ id: optId, partyId: optId, name: text, designation: optText, email: optText, phone: optText, mobile: optText, notes: optLong, active: z.boolean() }),
      "SELECT save_crm_contact($1, $2) AS result",
      ({ id: contact, partyId, active, ...i }) => [contact, { ...i, party_id: partyId, is_active: active }],
    ),
    "save-deal": action(
      z.object({ id: optId, title: text, partyId: optId, contactId: optId, amount: optMoney, isNew: z.boolean(), closesOn: optDate, source: optText, details: optLong, ownerId: optId }),
      "SELECT save_crm_deal($1, $2) AS result",
      (i) => [i.id, { title: i.title, party_id: i.partyId, contact_id: i.contactId, amount: i.amount, is_new: i.isNew, closes_on: i.closesOn, source: i.source, details: i.details, owner_id: i.ownerId }],
    ),
    "move-deal": action(z.object({ id, stage: text, note: optLong }), "SELECT move_crm_deal($1, $2, $3) AS result", (i) => [i.id, i.stage, i.note]),
    log: action(
      z.object({ on, id, kind: z.enum(["call", "note", "meeting"]), body: long, direction: z.enum(["in", "out", "missed"]).nullish(), outcome: optText, nextOn: optDate, next: optText }),
      "SELECT log_crm_activity($1, $2, $3, $4, $5, $6, $7, $8) AS result",
      (i) => [i.on, i.id, i.kind, i.body, i.direction ?? null, i.outcome, i.nextOn, i.next],
    ),
    "follow-up": action(
      z.object({ on, id, subject: text, dueOn: z.iso.date("Enter a date"), ownerId: id }),
      "SELECT add_crm_follow_up($1, $2, $3, $4, $5) AS result",
      (i) => [i.on, i.id, i.subject, i.dueOn, i.ownerId],
    ),
    "finish-follow-up": action(z.object({ id, note: optLong }), "SELECT finish_crm_follow_up($1, $2) AS result", (i) => [i.id, i.note]),
    // With id it changes a draft; with revisesId it makes the next revision of a quote that was sent.
    "save-quote": action(
      z.object({
        id: optId, revisesId: optId, subject: text, partyId: optId, contactId: optId, dealId: optId, validTill: z.iso.date("Enter a date"), address: optText, terms: optLong, discount: optMoney, ownerId: optId,
        lines: z.array(z.object({ itemId: id, kg, rate: money, discount: optMoney, taxPct: z.string().trim().regex(/^\d{1,2}(\.\d{1,2})?$/, "Enter GST as a percentage, for example 18"), hsn: optText, description: optText })).min(1, "Add at least one product").max(100),
      }),
      "SELECT save_crm_quote($1, $2, $3, $4) AS result",
      (i) => [i.id, i.revisesId, { subject: i.subject, party_id: i.partyId, contact_id: i.contactId, deal_id: i.dealId, valid_till: i.validTill, address: i.address, terms: i.terms, discount: i.discount, owner_id: i.ownerId },
        JSON.stringify(i.lines.map((l) => ({ item_id: l.itemId, qty: l.kg, rate: l.rate, discount: l.discount, tax_pct: l.taxPct, hsn: l.hsn, description: l.description })))],
    ),
    "move-quote": action(z.object({ id, stage: text, note: optLong }), "SELECT move_crm_quote($1, $2, $3) AS result", (i) => [i.id, i.stage, i.note]),
    "save-associate": action(
      z.object({ id: optId, name: text, currency, email: optText, country: optText, notes: optLong, active: z.boolean() }),
      "SELECT save_crm_associate($1, $2) AS result",
      ({ id: associate, active, ...i }) => [associate, { ...i, is_active: active }],
    ),
    "save-associate-contact": action(
      z.object({ id: optId, associateId: id, name: text, mobile: optText, email: optText, active: z.boolean() }),
      "SELECT save_crm_associate_contact($1, $2, $3) AS result",
      ({ id: contact, associateId, active, ...i }) => [contact, associateId, { ...i, is_active: active }],
    ),
    "save-campaign": action(
      z.object({
        id: optId, name: text, type: text, status: z.enum(["planned", "active", "done", "cancelled"]), startsOn: optDate, endsOn: optDate, place: optText, budget: optMoney, spent: optMoney, details: optLong, ownerId: optId,
      }),
      "SELECT save_crm_campaign($1, $2) AS result",
      ({ id: campaign, startsOn, endsOn, ownerId, ...i }) => [campaign, { ...i, starts_on: startsOn, ends_on: endsOn, owner_id: ownerId }],
    ),
    // Its parts follow, by PUT to crm/document.
    "add-document": action(
      z.object({ on: z.enum(["lead", "party", "deal", "campaign"]).nullable(), id: optId, name: text, kind: text, note: optLong, fileName: z.string().trim().min(1, "Choose a file").max(255), size: z.number().int().max(2 ** 31 - 1) }),
      "SELECT add_crm_document($1, $2, $3, $4, $5, $6, $7) AS result",
      (i) => [i.on, i.id, i.name, i.kind, i.note, i.fileName, i.size],
    ),
    "save-document": action(z.object({ id, name: text, kind: text, note: optLong }), "SELECT save_crm_document($1, $2, $3, $4) AS result", (i) => [i.id, i.name, i.kind, i.note]),
    "remove-document": action(z.object({ id }), "SELECT remove_crm_document($1) AS result", (i) => [i.id]),
  },
  files: { document: { add: "SELECT add_crm_document_part($1, $2, $3) AS result", read: "SELECT * FROM crm_document_file($1)" } },
  lists: {
    leads: personal("SELECT * FROM crm_leads_for_me()"),
    contacts: personal("SELECT * FROM crm_contacts_for_me()"),
    deals: personal("SELECT * FROM crm_deals_for_me()"),
    customers: personal("SELECT * FROM crm_customers_for_me()"),
    quotes: personal("SELECT * FROM crm_quotes_for_me()"),
    "quote-lines": personal("SELECT * FROM crm_quote_lines_for_me($1::bigint)", "quote"),
    "other-products": personal("SELECT * FROM crm_products_for_me()"),
    campaigns: personal("SELECT * FROM crm_campaigns_for_me()"),
    documents: personal("SELECT * FROM crm_documents_for_me()"),
    associates: personal("SELECT * FROM crm_associates_for_me()"),
    tasks: personal("SELECT * FROM crm_activities_for_me('task')"),
    meetings: personal("SELECT * FROM crm_activities_for_me('meeting')"),
    calls: personal("SELECT * FROM crm_activities_for_me('call')"),
    timeline: personal("SELECT * FROM crm_timeline_for_me($1, $2::bigint)", "on", "id"),
    "crm-waiting": personal("SELECT * FROM crm_waiting()"),
    // Who a lead, a deal or a follow-up can be given to.
    "crm-people": `SELECT u.id, u.name FROM app_users u JOIN positions p ON p.id = u.position_id
          WHERE u.is_active AND (p.is_management OR p.position_code IN ('SALES_HEAD', 'SALES')) ORDER BY u.name`,
  },
};
