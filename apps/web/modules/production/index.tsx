"use client";
import { ModulePage, type Screen } from "../../shared/module-page";
import { Register } from "./register";

const screens: Screen[] = [
  { name: "Work orders", Component: Register, lists: ["core/items", "production/register", "production/outputs", "store/reservations", "store/issues", "store/stock", "store/item-stock", "store/pools", "store/places"] },
];

export function ProductionModule() {
  return <ModulePage code="production" screens={screens} />;
}
