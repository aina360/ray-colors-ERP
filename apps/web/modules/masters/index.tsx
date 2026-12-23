"use client";
import { ModulePage, type Screen } from "../../shared/module-page";
import { AssociatePeople, Associates } from "../crm/associates";
import { AllProducts } from "./products";
import { Vendors } from "./vendors";

const screens: Screen[] = [
  { name: "Products", Component: AllProducts, lists: ["core/all-items", "crm/other-products"] },
  { name: "Vendors", Component: Vendors, lists: ["purchase/suppliers"] },
  { name: "Associates", Component: Associates, lists: ["crm/associates"] },
  { name: "Associates contact person", Component: AssociatePeople, lists: ["crm/associates"] },
];
export const MastersModule = () => <ModulePage code="masters" screens={screens} />;
