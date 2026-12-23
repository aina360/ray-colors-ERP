// What every module gives the API: the changes it can make and the lists it can show.
import { z } from "zod";

export type Action = { input: z.ZodType; sql: string; args: (i: any) => unknown[] };
/**
 * Read-only SQL. params names the values it takes from the address, in order: ?lot=00012
 * personal: the database must know who is asking, because what they get depends on it.
 */
export type List = string | { sql: string; params?: string[]; personal?: true };
export type ApiModule = {
  /** Part of the address: /api/<code>/<name> */
  code: string;
  /** Changes. Each one calls a single database function, which makes every decision. */
  actions: Record<string, Action>;
  lists: Record<string, List>;
  /** Files, kept in the database. add takes the id, the number of the part and its bytes; read takes the id and gives file_name and bytes. */
  files?: Record<string, { add: string; read: string }>;
  /** Housekeeping SQL, run when the API starts and once a day after that. */
  daily?: string[];
};
export const action = <S extends z.ZodType>(input: S, sql: string, args: (i: z.infer<S>) => unknown[]): Action => ({ input, sql, args });

// Field types shared by all modules.
const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : (v ?? null));
export const id = z.string().regex(/^\d{1,18}$/, "Choose an option");
// Weights stay text from the browser to PostgreSQL. They are never a JavaScript number.
export const kg = z.string().trim().regex(/^\d{1,11}(\.\d{1,3})?$/, "Enter kg with at most 3 decimals");
export const text = z.string().trim().min(1, "This is mandatory").max(500);
export const rate = z.string().trim().regex(/^\d{1,10}(\.\d{1,4})?$/, "Enter a cost with at most 4 decimals");
export const optKg = z.preprocess(blankToNull, kg.nullable());
export const optRate = z.preprocess(blankToNull, rate.nullable());
export const optBags = z.preprocess(blankToNull, z.string().regex(/^\d{1,6}$/, "Enter whole bags").nullable());
export const optId = z.preprocess(blankToNull, id.nullable());
export const optText = z.preprocess(blankToNull, z.string().trim().max(500).nullable());
export const optDate = z.preprocess(blankToNull, z.iso.date().nullable());
