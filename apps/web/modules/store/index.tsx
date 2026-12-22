"use client";
import { ModulePage, type Screen } from "../../shared/module-page";
import { Audits } from "./audits";
import { Godowns, Reports, Trace } from "./enquiry";
import { CustomerReturns, GoodsInward, Opening, Quality } from "./entry";
import { OutAndBack } from "./outwards";
import { Corrections, Movements, Stock, Transfers } from "./screens";

const s = (...names: string[]) => names.map((n) => `store/${n}`);
const screens: Screen[] = [
  { name: "Stock", Component: Stock, lists: ["core/items", ...s("pools", "item-stock", "stock", "places", "routes", "work-orders", "reservations", "washing-categories", "reorder")] },
  { name: "Goods inward", Component: GoodsInward, lists: ["core/items", ...s("goods-inward", "places")] },
  { name: "Customer returns", Component: CustomerReturns, lists: ["core/items", ...s("customer-returns", "places")] },
  { name: "Quality", Component: Quality, lists: s("qc-waiting", "qc-decisions", "places") },
  { name: "Transfers", Component: Transfers, lists: s("transfers", "stock", "places") },
  { name: "Out and back", Component: OutAndBack, lists: s("outwards", "job-workers", "stock", "places") },
  { name: "Corrections", Component: Corrections, lists: s("corrections") },
  { name: "Audits", Component: Audits, lists: ["core/users", ...s("audit-rounds", "audit-items", "stock", "corrections")] },
  { name: "Godowns", Component: Godowns, lists: s("stock", "places", "pools") },
  { name: "Trace", Component: Trace, lists: [] },
  { name: "Movements", Component: Movements, lists: s("movements") },
  { name: "Reports", Component: Reports, lists: s("alerts", "reorder", "in-transit", "outwards", "itc04", "valuation", "ageing", "differences", "overrides") },
  { name: "Opening balance", Component: Opening, lists: s("opening-status", "opening-lines", "pools") },
];

export function StoreModule() {
  return <ModulePage code="store" screens={screens} />;
}
