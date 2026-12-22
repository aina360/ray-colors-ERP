// HR & Payroll (docs/payroll-design.md). Salaries are private, so every list is personal: the database
// refuses anyone they are not for.
import { z } from "zod";
import { action, id, optDate, optId, optText, text, type ApiModule } from "../../module.ts";

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : (v ?? null));
const money = z.string().trim().regex(/^\d{1,9}(\.\d{1,2})?$/, "Enter rupees with at most 2 decimals");
const optMoney = z.preprocess(blankToNull, money.nullable());
const optSigned = z.preprocess(blankToNull, z.string().trim().regex(/^-?\d{1,9}(\.\d{1,2})?$/, "Enter rupees, with a minus to deduct").nullable());
const optDays = z.preprocess(blankToNull, z.string().trim().regex(/^\d{1,3}(\.\d{1,2})?$/, "Enter a number").nullable());
const optCount = z.preprocess(blankToNull, z.string().trim().regex(/^\d{1,3}$/, "Enter a whole number").nullable());
const month = z.string().regex(/^\d{4}-\d{2}$/, "Choose the month").transform((m) => `${m}-01`);
const kind = z.enum(["SF", "VS"], "Choose SF or VS");

const personal = (sql: string, ...params: string[]) => ({ personal: true as const, sql, params });

export const hr: ApiModule = {
  code: "hr",
  actions: {
    "save-company": action(
      z.object({ id: optId, code: text, name: text, hasPf: z.boolean(), hasEsi: z.boolean(), active: z.boolean() }),
      "SELECT save_pay_company($1, $2, $3, $4, $5, $6) AS result",
      (i) => [i.id, i.code, i.name, i.hasPf, i.hasEsi, i.active],
    ),
    "save-rules": action(
      z.object({ pfPct: money, pfCeiling: money, esiPct: money, esiCeiling: money, ptAmount: money, ptFrom: money, advancePct: money, minDailyWage: optMoney }),
      "SELECT save_pay_settings($1, $2, $3, $4, $5, $6, $7, $8) AS result",
      (i) => [i.pfPct, i.pfCeiling, i.esiPct, i.esiCeiling, i.ptAmount, i.ptFrom, i.advancePct, i.minDailyWage],
    ),
    "save-employee": action(
      z.object({
        id: optId, code: text, companyId: id, name: text, kind, department: optText, designation: optText, joinedOn: z.iso.date("Enter the date of joining"),
        leftOn: optDate, rate: money, basic: optMoney, hasPf: z.boolean(), hasEsi: z.boolean(), uan: optText, esicNo: optText, bankAccount: optText, ifsc: optText, reason: optText,
      }),
      "SELECT save_pay_employee($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) AS result",
      (i) => [i.id, i.code, i.companyId, i.name, i.kind, i.department, i.designation, i.joinedOn, i.leftOn, i.rate, i.basic, i.hasPf, i.hasEsi, i.uan, i.esicNo, i.bankAccount, i.ifsc, i.reason],
    ),
    "import-employees": action(
      z.object({
        rows: z.array(z.object({
          code: text, company: text, name: text, kind: text, department: optText, designation: optText, joined_on: z.iso.date("Write the joining date as 2025-04-01"),
          rate: money, basic: optMoney, has_pf: z.boolean(), has_esi: z.boolean(), bank_account: optText, ifsc: optText,
        })).min(1, "Paste at least one row").max(500, "Paste at most 500 rows at a time"),
      }),
      "SELECT import_pay_employees($1) AS result",
      (i) => [JSON.stringify(i.rows)],
    ),
    "save-attendance": action(
      z.object({
        companyId: id, month, kind, reason: optText,
        rows: z.array(z.object({
          employee_id: id, present: optDays, paid_leave: optDays, unpaid_leave: optDays, absent: optDays, holidays: optDays, short_leaves: optCount,
          hours: optDays, loan_emi: optMoney, tds: optMoney, adjustment: optSigned, remark: optText,
        })).min(1, "Enter at least one person's attendance"),
      }),
      "SELECT save_pay_attendance($1, $2, $3, $4, $5) AS result",
      (i) => [i.companyId, i.month, i.kind, JSON.stringify(i.rows), i.reason],
    ),
    "submit": action(z.object({ id }), "SELECT submit_pay_run($1) AS result", (i) => [i.id]),
    "return": action(z.object({ id, note: text }), "SELECT return_pay_run($1, $2) AS result", (i) => [i.id, i.note]),
    "approve": action(z.object({ id }), "SELECT approve_pay_run($1) AS result", (i) => [i.id]),
    "mark-paid": action(
      z.object({ ids: z.array(id).min(1, "Choose who was paid"), paidOn: z.iso.date("Enter the day it was paid"), mode: z.enum(["Bank", "Cash", "Cheque", "UPI"]), reference: optText }),
      "SELECT mark_pay_paid($1, $2, $3, $4) AS result",
      (i) => [i.ids, i.paidOn, i.mode, i.reference],
    ),
    "save-advance": action(
      z.object({ employeeId: id, month, worked: optDays, amount: money }),
      "SELECT save_pay_advance($1, $2, $3, $4) AS result",
      (i) => [i.employeeId, i.month, i.worked, i.amount],
    ),
  },
  lists: {
    "pay-waiting": personal("SELECT to_approve + to_pay + returned AS mine, * FROM pay_waiting()"),
    "companies": personal("SELECT * FROM pay_companies_for_me()"),
    "rules": personal("SELECT * FROM pay_settings_for_me()"),
    "employees": personal("SELECT e.*, e.joined_on::text AS joined_on, e.left_on::text AS left_on FROM pay_employees_for_me() e"),
    "runs": personal("SELECT r.*, r.month::text AS month FROM pay_runs_for_me() r"),
    "lines": personal("SELECT l.*, l.month::text AS month, l.paid_on::text AS paid_on FROM pay_lines_for_me($1) l", "run"),
    "changes": personal("SELECT * FROM pay_changes_for_me($1)", "run"),
    "sheet": personal("SELECT * FROM pay_sheet($1, ($2 || '-01')::date, $3)", "company", "month", "group"),
    "advances": personal("SELECT a.*, a.month::text AS month FROM pay_advances_for_me() a"),
  },
};
