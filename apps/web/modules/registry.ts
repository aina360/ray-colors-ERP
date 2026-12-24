// Every module of the ERP, in the order the build guide plans them. When a module is built, give it
// an href and its screens, and it appears in the side menu on its own.
import {
  ArrowLeftRight, Boxes, Building2, CalendarClock, CalendarDays, ChartColumn, ClipboardCheck, ClipboardList, Contact, FileText, FlaskConical, Handshake, History, IdCard, Layers, Mail, Network, Package, PackagePlus, PackageSearch, PhoneCall, Plug, Target,
  DoorOpen, Droplets, Factory, FolderOpen, HandCoins, IndianRupee, ListOrdered, Megaphone, Scale, Settings, ShoppingCart, SlidersHorizontal, Timer, Truck, Undo2, Users, Warehouse, type LucideIcon,
} from "lucide-react";
import { isOneOf, keeps, type Person } from "../shared/lib";

/** Something a person can enter. start opens that form at once (see useStart); without it the screen opens, to choose a row first. */
export type Entry = { label: string; about: string; who: (p: Person) => boolean; start?: string };
export type NavScreen = {
  name: string;
  /** One line under the screen's title. */
  about: string;
  icon: LucideIcon;
  group: string;
  /** Column of the module's waiting list shown beside the name, and who it concerns. */
  waiting?: { key: string; who: (p: Person) => boolean };
  /** What can be entered here, for the New entry menu. */
  adds?: Entry[];
  /** Leaves the page out of the menus of people it is not for. The database refuses them anyway. */
  who?: (p: Person) => boolean;
};
export type Module = { code: string; name: string; about: string; icon: LucideIcon; href?: string; waiting?: string; screens?: NavScreen[]; who?: (p: Person) => boolean };

export const slug = (name: string) => name.toLowerCase().replaceAll(" ", "-");
const head = (p: Person) => p.is_head;
const manages = (p: Person) => p.is_management;
const keepsAny = (p: Person) => p.is_head || p.pools_handled.length > 0;
const makes = (p: Person) => ["FG", "WASHING", "REUSABLE", "OFF_BATCH", "REJECTION", "SCRAP"].some((pool) => keeps(p, pool));
export const sells = (p: Person) => isOneOf(p, "SALES_HEAD", "SALES");
/** Who may enter the invoice number, by Ray Colors' own rule. The database's invoice_dispatch says the same. */
export const invoices = (p: Person) => isOneOf(p, "ACCOUNTS", "DISPATCH", "SALES_HEAD", "SALES");
/** Security, and the Dispatch Incharge at a unit without a guard. */
export const guards = (p: Person, hasGuard: boolean) => isOneOf(p, "SECURITY") || (!hasGuard && p.position_code === "DISPATCH");

/** Runs the lab: tests, parameters, allocation. The office may do this too, but labDecides is for the technical people only. */
export const labDecides = (p: Person) => isOneOf(p, "LAB_INCHARGE", "TECH_HEAD", "QC_HEAD");
export const labDesk = (p: Person) => labDecides(p) || p.position_code === "KD_OFFICE";
export const asksProductionQc = (p: Person) => isOneOf(p, "PRODUCTION", "PROD_HEAD", "LAB_INCHARGE", "TECH_HEAD", "QC_HEAD");
export const asksPurchaseQc = (p: Person) => isOneOf(p, "PURCHASE", "RM_HEAD", "RM_INCHARGE", "LAB_INCHARGE", "TECH_HEAD", "QC_HEAD");

/** Salaries: HR enters, Management approves, Accounts pays. Nobody else sees the module. */
export const runsHr = (p: Person) => isOneOf(p, "HR");
export const seesPay = (p: Person) => isOneOf(p, "HR", "ACCOUNTS");
export const paysSalaries = (p: Person) => isOneOf(p, "ACCOUNTS");

export const buys = (p: Person) => isOneOf(p, "PURCHASE", "RM_HEAD");

export const modules: Module[] = [
  {
    code: "store", name: "Store", about: "Goods inward, stock in nine pools, issues, transfers, audits, traceability and reports.", icon: Warehouse, href: "/store", waiting: "store/waiting",
    screens: [
      { name: "Stock", group: "Every day", icon: Boxes, about: "What is in each pool, where it sits, and how much of it is free to use.",
        adds: [{ label: "Issue, send out or correct a lot", about: "Choose the lot on Stock. Its buttons are at the end of its row.", who: keepsAny }] },
      { name: "Goods inward", group: "Every day", icon: PackagePlus, about: "Everything received goes into Quarantine first. Each line is its own lot.",
        adds: [{ label: "Receive goods", about: "Raw material, chips or packing from a supplier.", who: (p) => keeps(p, "QUARANTINE"), start: "receive" }] },
      { name: "Customer returns", group: "Every day", icon: Undo2, about: "Material a customer sends back goes into Rejection, under the lot number it was sold with.",
        adds: [{ label: "Receive a customer return", about: "Material a customer sends back.", who: (p) => keeps(p, "REJECTION"), start: "return" }] },
      { name: "Quality", group: "Every day", icon: FlaskConical, about: "Material in Quarantine is not free stock until QC clears it.", waiting: { key: "qc", who: (p) => p.can_release_qc },
        adds: [{ label: "Clear, hold or reject material", about: "Choose what is waiting in Quarantine.", who: (p) => p.can_release_qc }] },
      { name: "Transfers", group: "Every day", icon: ArrowLeftRight, about: "Until it is received, material is in transit and sits in no godown.", waiting: { key: "transfers", who: () => true },
        adds: [{ label: "Send a transfer", about: "From one unit to another, with a challan.", who: keepsAny, start: "transfer" }] },
      { name: "Out and back", group: "Every day", icon: Truck, about: "Job work and returnables. Away material is still your stock until it comes back into the same lot.", waiting: { key: "overdue", who: () => true },
        adds: [
          { label: "Send for job work", about: "To a job worker, for a process.", who: keepsAny, start: "job-work" },
          { label: "Send a returnable", about: "Drums, pallets or material that comes back.", who: keepsAny, start: "returnable" },
        ] },
      { name: "Corrections", group: "Control", icon: Scale, about: "Whoever raises a correction cannot approve it. To raise one, open the menu beside a lot on the Stock screen.", waiting: { key: "corrections", who: head } },
      { name: "Audits", group: "Control", icon: ClipboardCheck, about: "Random counts by someone who does not keep the stock.", waiting: { key: "audits", who: head },
        adds: [{ label: "Start an audit round", about: "Items to count, picked at random.", who: manages, start: "round" }] },
      { name: "Trace", group: "Look up", icon: PackageSearch, about: "What went into a lot, where it went, and every movement between." },
      { name: "Godowns", group: "Look up", icon: Warehouse, about: "One building, bay by bay." },
      { name: "Movements", group: "Look up", icon: History, about: "The last 200. Nothing here can be edited or deleted; a mistake is reversed." },
      { name: "Reports", group: "Look up", icon: ChartColumn, about: "Alerts, value, age, what is out to come back, ITC-04, differences and reserved material used elsewhere." },
      { name: "Opening balance", group: "Once only", icon: FileText, about: "The stock that was there on the first day." },
    ],
  },
  {
    code: "production", name: "Work orders", icon: ClipboardList, href: "/production", waiting: "production/waiting",
    about: "The work order sheet: what was ordered, produced, issued and given back for each lot, and the difference.",
    screens: [
      { name: "Work orders", group: "", icon: ClipboardList, about: "Issue material, record production and what comes back, and settle each lot.", waiting: { key: "late", who: head },
        adds: [
          { label: "New work order", about: "A product, the kg and the date. It gets the next lot number.", who: head, start: "order" },
          { label: "Record production and material back", about: "Choose the lot, then the menu at the end of its row.", who: makes },
        ] },
    ],
  },
  {
    code: "lab", name: "Lab", icon: FlaskConical, href: "/lab", waiting: "lab/waiting",
    about: "QC requests from Production, Purchase and Store: tests, operators, final readings and the report.",
    screens: [
      { name: "Requests", group: "Every day", icon: ClipboardList, about: "Every QC request and where it stands. Readings show once the report is locked.", waiting: { key: "to_decide", who: labDesk },
        adds: [
          { label: "Ask for Production QC", about: "Choose the lot. Its product and tests come by themselves.", who: asksProductionQc, start: "production" },
          { label: "Ask for Purchase QC", about: "A sample before shipment. Goods received ask by themselves.", who: asksPurchaseQc, start: "purchase" },
          { label: "Ask for Store QC", about: "Old, rejected or unknown material.", who: labDecides, start: "store" },
        ] },
      { name: "My tests", group: "Every day", icon: Timer, about: "The tests given to you, in the order to do them.", waiting: { key: "mine", who: () => true } },
      { name: "Queue", group: "Every day", icon: ListOrdered, about: "What each operator has to do next. Whoever runs the lab sets the order." },
      { name: "QC parameters", group: "Set up", icon: SlidersHorizontal, about: "What each product and raw material must measure. An item with parameters needs the Lab's pass before it is cleared or loaded.",
        adds: [{ label: "Set QC parameters", about: "Choose the product or raw material first.", who: labDesk }] },
      { name: "Tests", group: "Set up", icon: FlaskConical, about: "Each test with its machine, minutes and the operators who may do it.",
        adds: [{ label: "New lab test", about: "Its unit, method, minutes and operators.", who: labDesk, start: "test" }] },
    ],
  },
  {
    code: "sales", name: "Sales", icon: ShoppingCart, href: "/sales", waiting: "sales/waiting",
    about: "Sales orders and every dispatch: planned by Sales, loaded by Dispatch, invoiced by Accounts, let out by Security.",
    screens: [
      { name: "Sales orders", group: "", icon: ClipboardList, about: "The Sales Orders sheet: ordered, dispatched till date and balance for each order.", waiting: { key: "late", who: sells },
        adds: [
          { label: "New sales order", about: "A party, a product and the kg.", who: sells, start: "order" },
          { label: "Plan a dispatch", about: "Choose the order, then Plan dispatch.", who: sells },
        ] },
      { name: "Dispatches", group: "", icon: Truck, about: "Each dispatch from plan to gate. The finished goods leave Store when Dispatch loads them.", waiting: { key: "to_load", who: (p) => keeps(p, "FG") },
        adds: [
          { label: "Load a vehicle", about: "Choose the planned dispatch, then Load.", who: (p) => keeps(p, "FG") },
          { label: "Enter an invoice number", about: "Choose the loaded dispatch, then Invoice.", who: invoices },
        ] },
      { name: "Gate", group: "", icon: DoorOpen, about: "For Security: invoiced vehicles that may leave, and what left today.", waiting: { key: "at_gate", who: (p) => isOneOf(p, "SECURITY") },
        adds: [{ label: "Let a vehicle out", about: "Choose the invoiced vehicle, then Let out.", who: (p) => guards(p, false) }] },
      { name: "Parties", group: "", icon: Users, about: "Customers. Sales adds and changes these.",
        adds: [{ label: "New party", about: "A customer, with GSTIN and state.", who: sells, start: "party" }] },
      { name: "Leads", group: "Customers", icon: Target, about: "Everyone who may become a customer, from exhibitions, calls and enquiries.", who: sells,
        adds: [{ label: "New lead", about: "A company that may buy.", who: sells, start: "lead" }] },
      { name: "Contacts", group: "Customers", icon: Contact, about: "The people at each account.", who: sells,
        adds: [{ label: "New contact", about: "A person at an account.", who: sells, start: "contact" }] },
      { name: "Accounts", group: "Customers", icon: Building2, about: "Each customer with their people, deals, quotes and full history. They are the same customers as in Parties.", who: sells },
      { name: "Deals", group: "Customers", icon: Handshake, about: "What each customer needs, from inquiry to R&D, trial sample, quotation, and won or lost.", who: sells,
        adds: [{ label: "New deal", about: "What an existing customer needs.", who: sells, start: "deal" }] },
      { name: "Campaigns", group: "Customers", icon: Megaphone, about: "Exhibitions, mailings and other efforts, what each cost, and the leads it brought.", who: sells,
        adds: [{ label: "New campaign", about: "An exhibition, a mailing or a visit round.", who: sells, start: "campaign" }] },
      { name: "Documents", group: "Customers", icon: FolderOpen, about: "Catalogues, price lists, data sheets, agreements and other files, on their own or about a customer.", who: sells,
        adds: [{ label: "New document", about: "A file from this computer or phone.", who: sells, start: "document" }] },
    ],
  },
  {
    code: "sales-process", name: "Sales Process", icon: FileText, href: "/sales-process", who: sells, about: "Quotes and their revisions. Only Sales and Management see it.",
    screens: [
      { name: "Quotes", group: "", icon: FileText, about: "Prices given to customers, with every revision: draft, sent, negotiation, and won or lost.",
        adds: [{ label: "New quote", about: "Products and rates for a customer.", who: sells, start: "quote" }] },
    ],
  },
  {
    code: "activities", name: "Activities", icon: CalendarClock, href: "/activities", waiting: "crm/crm-waiting", who: sells, about: "Tasks, meetings and calls with leads and customers. Only Sales and Management see it.",
    screens: [
      { name: "Tasks", group: "", icon: ClipboardCheck, about: "What was promised and by when, the oldest first.", waiting: { key: "due", who: () => true },
        adds: [{ label: "New task", about: "Something to do for a lead or an account, by a date.", who: sells, start: "task" }] },
      { name: "Meetings", group: "", icon: Users, about: "Meetings and visits that were held, and what was said.",
        adds: [{ label: "New meeting", about: "A meeting or visit that was held.", who: sells, start: "meeting" }] },
      { name: "Calls", group: "", icon: PhoneCall, about: "Every call made, received or missed, the latest first.",
        adds: [{ label: "New call", about: "What was said, and what to do next.", who: sells, start: "call" }] },
      { name: "Calendar", group: "", icon: CalendarDays, about: "Tasks on the day they are due, and the meetings and calls of each day." },
    ],
  },
  {
    code: "masters", name: "Masters", icon: Layers, href: "/masters", about: "Products, vendors and associates.",
    screens: [
      { name: "Products", group: "", icon: Package, about: "The finished goods that are sold. They are the same as in Setup, Items. A head can add or change these.",
        adds: [{ label: "New product", about: "A finished product that is sold.", who: head, start: "product" }] },
      { name: "Vendors", group: "", icon: Factory, about: "Who material is bought from. Purchase and the RM Store Head add and change these.",
        adds: [{ label: "New vendor", about: "With GSTIN, address and contact.", who: buys, start: "vendor" }] },
      { name: "Associates", group: "", icon: Network, about: "The agents and partners who bring business.", who: sells,
        adds: [{ label: "New associate", about: "An agent or a partner.", who: sells, start: "associate" }] },
      { name: "Associates contact person", group: "", icon: Contact, about: "The people at each associate.", who: sells,
        adds: [{ label: "New contact person", about: "A person at an associate.", who: sells, start: "person" }] },
    ],
  },
  {
    code: "integrations", name: "Integrations", icon: Plug, href: "/integrations", who: sells, about: "Other services the ERP works with. Only Sales and Management see it.",
    screens: [{ name: "SalesInbox", group: "", icon: Mail, about: "The emails of leads, contacts and accounts." }],
  },
  {
    code: "hr", name: "HR & Payroll", icon: Users, href: "/hr", waiting: "hr/pay-waiting", who: seesPay, about: "Attendance, advances, salaries, approval and payment. Only Management, HR and Accounts see it.",
    screens: [
      { name: "Salaries", group: "Every month", icon: IndianRupee, about: "Each company’s salary for a month: with HR, waiting for Management, or approved for Accounts to pay.", waiting: { key: "mine", who: seesPay } },
      { name: "Attendance", group: "Every month", icon: ClipboardCheck, about: "Enter the days or hours of the month. The salary is worked out as you save.", who: runsHr,
        adds: [{ label: "Enter attendance", about: "Choose the company, the month and the group.", who: runsHr }] },
      { name: "Advances", group: "Every month", icon: HandCoins, about: "Given around the 22nd. Each comes off that month’s salary by itself and cannot be changed.",
        adds: [{ label: "Give an advance", about: "Up to 40% of a month’s pay, and no more than is earned.", who: runsHr, start: "advance" }] },
      { name: "Employees", group: "Set up", icon: IdCard, about: "Who is on the payroll, what they earn and what is deducted. Only Management changes anyone’s pay.", who: runsHr,
        adds: [{ label: "New employee", about: "Their company, group, pay, PF and ESI.", who: runsHr, start: "employee" }] },
      { name: "Salary rules", group: "Set up", icon: SlidersHorizontal, about: "The companies and the PF, ESI and professional tax figures. Only Management changes these.", who: runsHr },
    ],
  },
  { code: "purchase", name: "Purchase", icon: PackagePlus, about: "Indents and supplier orders. The vendors are in Masters." },
  { code: "costing", name: "Costing", icon: ChartColumn, about: "Actual against standard cost. Reads the cost carried by every issue." },
  {
    code: "setup", name: "Setup", about: "Items, godowns and bays, people and what each position may do.", icon: Settings, href: "/setup",
    screens: [
      { name: "Items", group: "", icon: Layers, about: "Raw materials, chips, packing and finished goods. A head can add or change these.",
        adds: [{ label: "New item", about: "A raw material, chips, packing or a finished product.", who: head, start: "item" }] },
      { name: "Godowns", group: "", icon: Warehouse, about: "A head can add or change these. One that still holds stock cannot be switched off.",
        adds: [{ label: "New godown", about: "A unit. Add its bays next.", who: head, start: "godown" }] },
      { name: "Washing categories", group: "", icon: Droplets, about: "The colours washing is sorted by. A head can add or switch these off.",
        adds: [{ label: "New washing category", about: "A colour washing is sorted by.", who: head, start: "category" }] },
      { name: "Job workers", group: "", icon: Factory, about: "Who material is sent to for job work. ITC-04 needs each one's GSTIN and state. A head can add or change these.",
        adds: [{ label: "New job worker", about: "Who material is sent to for a process.", who: head, start: "job-worker" }] },
      { name: "People", group: "", icon: Users, about: "Who can sign in. What someone may do comes from their position. Only Management can change this.",
        adds: [{ label: "New person", about: "Then give them a sign-in from their menu.", who: manages, start: "person" }] },
      { name: "Positions", group: "", icon: IdCard, about: "An incharge can enter stock only for the pools ticked here. A head can enter for any pool, but cannot audit the ones they keep." },
    ],
  },
];
