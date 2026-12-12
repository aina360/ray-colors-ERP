import type { ApiModule } from "../../module.ts";
import { actions } from "./actions.ts";
import { lists } from "./lists.ts";

export const store: ApiModule = { code: "store", actions, lists, daily: ["SELECT flag_non_moving()"] };
