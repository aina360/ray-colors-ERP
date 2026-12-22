// Every module the API serves. To add one, write its folder and list it here.
import type { ApiModule } from "../module.ts";
import { core } from "./core.ts";
import { hr } from "./hr/index.ts";
import { lab } from "./lab/index.ts";
import { production } from "./production/index.ts";
import { sales } from "./sales/index.ts";
import { store } from "./store/index.ts";

export const modules = new Map<string, ApiModule>([core, store, production, lab, sales, hr].map((m) => [m.code, m]));
