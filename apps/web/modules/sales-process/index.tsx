"use client";
import { ModulePage, type Screen } from "../../shared/module-page";
import { Quotes } from "../crm/quotes";

const screens: Screen[] = [{ name: "Quotes", Component: Quotes, lists: ["crm/quotes", "crm/customers", "crm/contacts", "crm/deals", "crm/crm-people", "sales/products"] }];
export const SalesProcessModule = () => <ModulePage code="sales-process" screens={screens} />;
