// Every module of the ERP, in the order the build guide plans them. When a module is built, give it
// an href and its screens, and it appears in the side menu on its own.
import {
  ArrowLeftRight, Boxes, ChartColumn, ClipboardCheck, ClipboardList, FileText, FlaskConical, History, IdCard, Layers, PackagePlus, PackageSearch,
  Droplets, Scale, Settings, Undo2, Users, Warehouse, type LucideIcon,
} from "lucide-react";
import type { Person } from "../shared/lib";

export type NavScreen = {
  name: string;
  /** One line under the screen's title. */
  about: string;
  icon: LucideIcon;
  group: string;
  /** Column of the module's waiting list shown beside the name, and who it concerns. */
  waiting?: { key: string; who: (p: Person) => boolean };
};
export type Module = { code: string; name: string; about: string; icon: LucideIcon; href?: string; waiting?: string; screens?: NavScreen[] };

export const slug = (name: string) => name.toLowerCase().replaceAll(" ", "-");
const head = (p: Person) => p.is_head;

export const modules: Module[] = [
  {
    code: "store", name: "Store", about: "Goods inward, stock in nine pools, issues, transfers, audits, traceability and reports.", icon: Warehouse, href: "/store", waiting: "store/waiting",
    screens: [
      { name: "Stock", group: "Every day", icon: Boxes, about: "What is in each pool, where it sits, and how much of it is free to use." },
      { name: "Goods inward", group: "Every day", icon: PackagePlus, about: "Everything received goes into Quarantine first. Each line is its own lot." },
      { name: "Customer returns", group: "Every day", icon: Undo2, about: "Material a customer sends back goes into Rejection, under the lot number it was sold with." },
      { name: "Quality", group: "Every day", icon: FlaskConical, about: "Material in Quarantine is not free stock until QC clears it.", waiting: { key: "qc", who: (p) => p.can_release_qc } },
      { name: "Transfers", group: "Every day", icon: ArrowLeftRight, about: "Until it is received, material is in transit and sits in no godown.", waiting: { key: "transfers", who: () => true } },
      { name: "Corrections", group: "Control", icon: Scale, about: "Whoever raises a correction cannot approve it. To raise one, open the menu beside a lot on the Stock screen.", waiting: { key: "corrections", who: head } },
      { name: "Audits", group: "Control", icon: ClipboardCheck, about: "Random counts by someone who does not keep the stock.", waiting: { key: "audits", who: head } },
      { name: "Trace", group: "Look up", icon: PackageSearch, about: "What went into a lot, where it went, and every movement between." },
      { name: "Godowns", group: "Look up", icon: Warehouse, about: "One building, bay by bay." },
      { name: "Movements", group: "Look up", icon: History, about: "The last 200. Nothing here can be edited or deleted; a mistake is reversed." },
      { name: "Reports", group: "Look up", icon: ChartColumn, about: "Alerts, value, age, differences and reserved material used elsewhere." },
      { name: "Opening balance", group: "Once only", icon: FileText, about: "The stock that was there on the first day." },
    ],
  },
  {
    code: "production", name: "Work orders", icon: ClipboardList, href: "/production", waiting: "production/waiting",
    about: "The work order sheet: what was ordered, produced, issued and given back for each lot, and the difference.",
    screens: [
      { name: "Work orders", group: "", icon: ClipboardList, about: "Issue material, record production and what comes back, and settle each lot.", waiting: { key: "late", who: head } },
    ],
  },
  { code: "qc", name: "QC", icon: FlaskConical, about: "Tests and releases. Moves material out of Quarantine, and clears finished goods for dispatch." },
  { code: "dispatch", name: "Dispatch", icon: ArrowLeftRight, about: "Customer orders. Reserves finished goods in Store and sends them out." },
  { code: "purchase", name: "Purchase", icon: PackagePlus, about: "Indents and supplier orders. Reads free and reserved stock from Store." },
  { code: "costing", name: "Costing", icon: ChartColumn, about: "Actual against standard cost. Reads the cost carried by every issue." },
  {
    code: "setup", name: "Setup", about: "Items, godowns and bays, people and what each position may do.", icon: Settings, href: "/setup",
    screens: [
      { name: "Items", group: "", icon: Layers, about: "Raw materials, chips, packing and finished goods. A head can add or change these." },
      { name: "Godowns", group: "", icon: Warehouse, about: "A head can add or change these. One that still holds stock cannot be switched off." },
      { name: "Washing categories", group: "", icon: Droplets, about: "The colours washing is sorted by. A head can add or switch these off." },
      { name: "People", group: "", icon: Users, about: "Who can sign in. What someone may do comes from their position. Only Management can change this." },
      { name: "Positions", group: "", icon: IdCard, about: "An incharge can enter stock only for the pools ticked here. A head can enter for any pool, but cannot audit the ones they keep." },
    ],
  },
];
