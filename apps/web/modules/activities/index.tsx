"use client";
import { ModulePage, type Screen } from "../../shared/module-page";
import { Calls, Meetings, Tasks } from "../crm/activities";

const about = ["crm/customers", "crm/leads"];
const screens: Screen[] = [
  { name: "Tasks", Component: Tasks, lists: ["crm/tasks", "crm/crm-people", ...about] },
  { name: "Meetings", Component: Meetings, lists: ["crm/meetings", ...about] },
  { name: "Calls", Component: Calls, lists: ["crm/calls", ...about] },
];
export const ActivitiesModule = () => <ModulePage code="activities" screens={screens} />;
