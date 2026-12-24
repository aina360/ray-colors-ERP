"use client";
import { ModulePage, type Screen } from "../../shared/module-page";
import { Calls, Meetings, Tasks } from "../crm/activities";
import { Calendar } from "../crm/calendar";

const about = ["crm/customers", "crm/leads"];
const screens: Screen[] = [
  { name: "Tasks", Component: Tasks, lists: ["crm/tasks", "crm/crm-people", ...about] },
  { name: "Meetings", Component: Meetings, lists: ["crm/meetings", ...about] },
  { name: "Calls", Component: Calls, lists: ["crm/calls", ...about] },
  { name: "Calendar", Component: Calendar, lists: ["crm/tasks", "crm/meetings", "crm/calls", "crm/crm-people", ...about] },
];
export const ActivitiesModule = () => <ModulePage code="activities" screens={screens} />;
