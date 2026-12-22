// HR & Payroll: the sums, who may see and change them, and the way a month goes from HR to the bank.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { app, as, call, closePools, makeUser, refused } from "./helpers.js";

let hr: string, accounts: string, mgmt: string, other: string;
const tag = () => Math.random().toString(36).slice(2, 8).toUpperCase();
/** The first day of the month n months before this one. */
const month = (n: number) => {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth() - n, 1)).toISOString().slice(0, 10);
};

beforeAll(async () => {
  [hr, accounts, mgmt, other] = (await Promise.all(["HR", "ACCOUNTS", "MANAGEMENT", "PROD_HEAD"].map((p) => makeUser(p)))) as any;
});
afterAll(closePools);

const rows = (user: string, sql: string, ...args: unknown[]) => as(user, async (c) => (await c.query(sql, args)).rows);
/** A company of its own for each story, so that "everyone has attendance" means only its people. */
const company = (pf = true, esi = true) => call(mgmt, "save_pay_company", null, `C${tag()}`, `Company ${tag()}`, pf, esi, true);
type Person = { kind?: "SF" | "VS"; rate?: string; basic?: string | null; pf?: boolean; esi?: boolean; by?: string };
async function employee(co: string, o: Person = {}): Promise<string> {
  const code = `E${tag()}`;
  return call(o.by ?? hr, "save_pay_employee", null, code, co, `Person ${code}`, o.kind ?? "SF", null, null, "2024-01-01", null,
    o.rate ?? "21500", o.basic ?? null, o.pf ?? true, o.esi ?? true, null, null, null, null, null);
}
const enter = (co: string, m: string, kind: string, people: object[], reason: string | null = null, by = hr) =>
  call(by, "save_pay_attendance", co, m, kind, JSON.stringify(people), reason);
const lineOf = async (run: string, id: string) => (await rows(mgmt, "SELECT * FROM pay_lines_for_me($1)", run)).find((l) => l.employee_id === id)!;

describe("the sums", () => {
  test("a full month: PF and ESI on Basic + DA, professional tax, net to the rupee", async () => {
    const co = await company();
    const urvik = await employee(co, { basic: "14208" });
    const run = await enter(co, month(1), "SF", [{ employee_id: urvik, present: 26 }]);
    expect(await lineOf(run, urvik)).toMatchObject({ earned: "21500.00", wages: "14208.00", pf: "1705.00", esi: "107.00", pt: "200.00", net: "19488.00" });
  });

  test("26 is the divisor with no upper limit; leave, short leave and absence", async () => {
    const co = await company(false, false);
    const [a, b] = [await employee(co, { rate: "26000" }), await employee(co, { rate: "26000" })];
    const run = await enter(co, month(1), "SF", [
      { employee_id: a, present: 27 },
      { employee_id: b, present: 22, paid_leave: 2, unpaid_leave: 1, absent: 1, short_leaves: 4 },
    ]);
    expect(await lineOf(run, a)).toMatchObject({ earned: "27000.00", pf: "0.00", esi: "0.00" });
    // 22 + 2 paid leave - 1 for the third and fourth short leave = 23 days; the absent day costs half a day more.
    expect(await lineOf(run, b)).toMatchObject({ paid_days: "23.0", earned: "23000.00", absence_cut: "500.00", net: "22300.00" });
    await refused(enter(co, month(1), "SF", [{ employee_id: a, present: 20, paid_leave: 3 }]), "RC008", /at most 2 paid leaves/);
    await refused(enter(co, month(1), "SF", [{ employee_id: a, present: 31, absent: 1 }]), "RC008", /more than the month/);
    await refused(enter(co, month(1), "SF", [{ employee_id: a, present: 20.25 }]), "RC008", /whole or half/);
    await refused(enter(co, month(1), "SF", [{ employee_id: a, present: 26, adjustment: -100 }]), "RC008", /write why/);
  });

  test("daily wage is paid by the hour; PF is on at least half; a typed adjustment comes after the deductions", async () => {
    const co = await company();
    const v = await employee(co, { kind: "VS", rate: "546" });
    const run = await enter(co, month(1), "VS", [{ employee_id: v, hours: 208, tds: 0, loan_emi: 500, adjustment: 250, remark: "Extra shift not on the machine" }]);
    expect(await lineOf(run, v)).toMatchObject({ earned: "14196.00", wages: "7098.00", pf: "852.00", esi: "54.00", pt: "200.00", net: "12840.00" });
  });

  test("a company that is not registered deducts neither PF nor ESI", async () => {
    const co = await company(false, false);
    const p = await employee(co);
    const run = await enter(co, month(1), "SF", [{ employee_id: p, present: 26 }]);
    expect(await lineOf(run, p)).toMatchObject({ pf: "0.00", esi: "0.00", pt: "200.00" });
  });

  test("a negative net is taken from the next month", async () => {
    const co = await company(false, false);
    const p = await employee(co, { rate: "26000" });
    const first = await enter(co, month(2), "SF", [{ employee_id: p, present: 1, loan_emi: 3000 }]);
    expect((await lineOf(first, p)).net).toBe("-2000.00");
    const second = await enter(co, month(1), "SF", [{ employee_id: p, present: 26 }]);
    await call(hr, "submit_pay_run", second);
    await call(hr, "submit_pay_run", first);
    await refused(call(mgmt, "approve_pay_run", second), "RC008", /earlier month first/);
    await call(mgmt, "approve_pay_run", first);
    expect(await lineOf(second, p)).toMatchObject({ brought_forward: "2000.00", net: "23800.00" });
  });
});

describe("the month", () => {
  test("HR submits, Management returns and approves, Accounts pays; every later change is kept", async () => {
    const co = await company(false, false);
    const [p, q] = [await employee(co, { rate: "26000" }), await employee(co, { rate: "13000" })];
    const run = await enter(co, month(1), "SF", [{ employee_id: p, present: 20 }]);
    await refused(call(hr, "submit_pay_run", run), "RC008", /No attendance is entered for/);
    await enter(co, month(1), "SF", [{ employee_id: q, present: 26 }]);
    expect(await rows(mgmt, "SELECT * FROM pay_changes_for_me($1)", run)).toEqual([]);
    await call(hr, "submit_pay_run", run);
    await refused(enter(co, month(1), "SF", [{ employee_id: p, present: 21 }]), "RC008", /with Management/);
    expect((await rows(accounts, "SELECT * FROM pay_runs_for_me()")).map((r) => r.id)).not.toContain(run);
    expect(await rows(accounts, "SELECT * FROM pay_lines_for_me($1)", run)).toEqual([]);
    await refused(call(hr, "approve_pay_run", run), "RC007");

    await call(mgmt, "return_pay_run", run, "Check the days of the first person");
    await refused(enter(co, month(1), "SF", [{ employee_id: p, present: 22 }]), "RC008", /Say why/);
    await enter(co, month(1), "SF", [{ employee_id: p, present: 22 }, { employee_id: q, present: 26 }], "Two days were missed");
    expect(await rows(mgmt, "SELECT what, old_value, new_value, reason FROM pay_changes_for_me($1)", run))
      .toEqual([{ what: "Present days", old_value: "20", new_value: "22", reason: "Two days were missed" }]);

    await call(hr, "submit_pay_run", run);
    await call(mgmt, "approve_pay_run", run);
    await refused(enter(co, month(1), "SF", [{ employee_id: p, present: 26 }], "late"), "RC008", /cannot be changed/);

    const lines = await rows(accounts, "SELECT * FROM pay_lines_for_me($1)", run);
    const ids = lines.map((l) => l.id);
    const pay = (by: string) => as(by, async (c) => (await c.query("SELECT mark_pay_paid($1, current_date, 'Bank', 'UTR 1') AS v", [ids])).rows[0].v);
    await refused(pay(hr), "RC007");
    expect(await pay(accounts)).toBe(2);
    await refused(pay(accounts), "RC008", /already paid/);
  });

  test("a month saved by mistake and never submitted does not hold up the next", async () => {
    const co = await company(false, false);
    const p = await employee(co);
    await enter(co, month(2), "SF", [{ employee_id: p, present: 26 }]);
    const run = await enter(co, month(1), "SF", [{ employee_id: p, present: 26 }]);
    await call(hr, "submit_pay_run", run);
    await call(mgmt, "approve_pay_run", run);
  });

  test("an advance is limited, entered once, and comes off that month's salary", async () => {
    const co = await company(false, false);
    const p = await employee(co, { rate: "26000" });
    const give = (amount: string, worked = "20", by = hr) => call(by, "save_pay_advance", p, month(1), worked, amount);
    await refused(give("10401"), "RC008", /at most ₹10400/);
    await refused(give("5001", "5"), "RC008", /at most ₹5000/);
    await refused(give("100", "20", accounts), "RC007");
    await give("10000");
    await refused(give("100"), "RC008", /cannot be changed/);
    const run = await enter(co, month(1), "SF", [{ employee_id: p, present: 26 }]);
    expect(await lineOf(run, p)).toMatchObject({ advance: "10000.00", net: "15800.00" });
  });
});

describe("who may see and change pay", () => {
  test("nobody outside Management, HR and Accounts; and not by reading the tables", async () => {
    for (const fn of ["pay_companies_for_me", "pay_settings_for_me", "pay_employees_for_me", "pay_runs_for_me", "pay_advances_for_me"]) {
      await refused(rows(other, `SELECT * FROM ${fn}()`), "RC007");
    }
    expect(await rows(other, "SELECT * FROM pay_waiting()")).toEqual([{ to_approve: 0, to_pay: 0, returned: 0 }]);
    for (const table of ["pay_employees", "pay_lines", "pay_runs", "pay_employee_list", "pay_line_list"]) {
      await refused(app.query(`SELECT * FROM ${table}`), "42501");
    }
  });

  test("only Management changes pay, and only Management is told who is below the minimum wage", async () => {
    const co = await company();
    const id = await employee(co, { kind: "VS", rate: "300" });
    const save = (by: string, rate: string, reason: string | null) =>
      call(by, "save_pay_employee", id, `K${id}`, co, "Renamed", "VS", null, null, "2024-01-01", null, rate, null, true, true, null, null, null, null, reason);
    await refused(save(hr, "600", "raise"), "RC007", /Only Management/);
    await refused(save(mgmt, "600", null), "RC008", /why/);
    await call(mgmt, "save_pay_settings", 12, 25000, 0.75, 21000, 200, 12000, 40, 500);
    const flag = async (by: string) => (await rows(by, "SELECT * FROM pay_employees_for_me()")).find((e) => e.id === id)!.below_minimum;
    expect(await flag(mgmt)).toBe(true);
    expect(await flag(hr)).toBeNull();
    await save(mgmt, "600", "Annual increment");
    expect(await flag(mgmt)).toBe(false);
  });

  test("pasted rows are all added or none, and the row is named", async () => {
    const good = { code: `I${tag()}`, company: "RC", name: "Pasted One", kind: "sf", joined_on: "2025-04-01", rate: 18000, has_pf: true, has_esi: true };
    const bad = { ...good, code: `I${tag()}`, company: "Nowhere" };
    await refused(call(hr, "import_pay_employees", JSON.stringify([good, bad])), "RC008", /Row 2: there is no company/);
    await refused(call(hr, "import_pay_employees", JSON.stringify([good, { ...good, code: `I${tag()}`, rate: 0 }])), "RC008", /Row 2: Enter the monthly gross/);
    expect(await call(hr, "import_pay_employees", JSON.stringify([good]))).toBe(1);
  });
});
