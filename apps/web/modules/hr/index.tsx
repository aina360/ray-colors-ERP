"use client";
// HR & Payroll (docs/payroll-design.md). The salary run is in salaries.tsx and attendance.tsx; this file puts
// the screens together and holds advances, employees and the salary rules.
import { ClipboardPaste, Pencil, Plus } from "lucide-react";
import { ApiError, day, type Row } from "../../shared/lib";
import { LoadState, ModulePage, useLists, useStart, type Screen, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, Panel, Table, useFind, type Field, type Values } from "../../shared/ui";
import { runsHr } from "../registry";
import { Attendance } from "./attendance";
import { GROUP, monthOf, months, plain, rs } from "./common";
import { Salaries } from "./salaries";

const YES_NO = [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }];
const GROUPS = Object.entries(GROUP).map(([value, label]) => ({ value, label }));

// ------------------------------------------------------------------ advances

function Advances(props: ScreenProps) {
  const { me } = useMe();
  return (
    <Panel action={runsHr(me) && <GiveAdvance {...props} />}>
      <Table head={["Month", "Person", "Company", { n: "Worked so far" }, { n: "Advance" }, "Entered by"]} empty="No advance has been given.">
        {props.data.advances!.map((a) => (
          <tr key={a.id}>
            <td className="whitespace-nowrap">{monthOf(a.month)}</td>
            <td className="font-medium">{a.name}<span className="block text-xs font-normal text-soft">{a.emp_code}</span></td>
            <td>{a.company}</td>
            <td className="num">{plain(a.worked)} {a.kind === "SF" ? "days" : "hours"}</td>
            <td className="num font-semibold">{rs(a.amount)}</td>
            <td>{a.entered_by}</td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}

function GiveAdvance(props: ScreenProps) {
  const { data, failed, load, ready } = useLists(["hr/employees"]);
  if (!ready) return <LoadState ready={false} failed={failed} retry={load} />;
  return <AdvanceButton {...props} people={data.employees!.filter((e) => !e.left_on)} />;
}

function AdvanceButton({ open, people }: ScreenProps & { people: Row[] }) {
  const give = () => open({
    title: "Give an advance", about: "Once saved it cannot be changed. It comes off this month's salary by itself.",
    action: "hr/save-advance", button: "Save", done: "Advance saved",
    fields: [
      { name: "employeeId", label: "Who", type: "select", options: people.map((p) => ({ value: p.id, label: `${p.name} · ${p.emp_code} · ${p.company}` })) },
      { name: "month", label: "Month", type: "select", options: months(2).map((m) => ({ value: m, label: monthOf(m) })) },
      { name: "worked", label: "Days worked so far (hours for VS)", type: "kg" },
      { name: "amount", label: "Advance, ₹", type: "kg" },
    ],
    body: (v) => v,
  });
  useStart({ advance: people.length > 0 && give });
  return <Button tone="main" disabled={!people.length} onClick={give}><Plus size={16} aria-hidden />Give an advance</Button>;
}

// ----------------------------------------------------------------- employees

/** The columns of a pasted row, in the order of the company sheet. */
const PASTE = ["code", "company", "name", "kind", "department", "designation", "joined_on", "rate", "basic", "has_pf", "has_esi", "bank_account", "ifsc"];
const bad = (message: string) => { throw new ApiError(message, "INPUT"); };

function pasted(text: string) {
  const lines = text.split("\n").map((l) => l.replace(/\r$/, "")).filter((l) => l.trim());
  const rows = lines.map((l) => l.split(l.includes("\t") ? "\t" : ",").map((c) => c.trim()));
  if (rows[0]?.[0]?.toLowerCase() === "code") rows.shift();
  return rows.map((cells, i) => {
    const row: Record<string, unknown> = Object.fromEntries(PASTE.map((k, n) => [k, cells[n] ?? ""]));
    const yes = (v: unknown, what: string) => (/^y/i.test(v as string) ? true : /^n/i.test(v as string) ? false : bad(`Row ${i + 1}: write Yes or No for ${what}`));
    const indian = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(row.joined_on as string);
    if (indian) row.joined_on = `${indian[3]}-${indian[2]!.padStart(2, "0")}-${indian[1]!.padStart(2, "0")}`;
    // A sheet may show 21,500 or ₹21500.
    const amount = (v: unknown) => (v as string).replace(/[₹,\s]/g, "");
    return { ...row, rate: amount(row.rate), basic: amount(row.basic), has_pf: yes(row.has_pf, "PF"), has_esi: yes(row.has_esi, "ESI") };
  });
}

function Employees({ data, open }: ScreenProps) {
  const { me } = useMe();
  const [rows, find] = useFind(data.employees!, ["name", "emp_code", "company", "department", "kind"], "Find name, code or department");
  const companies = data.companies!.filter((c) => c.is_active).map((c) => ({ value: c.id as string, label: c.name as string }));
  const fields = (e?: Row): Field[] => [
    { name: "code", label: "Employee code", initial: e?.emp_code ?? "" },
    { name: "name", label: "Name", initial: e?.name ?? "" },
    { name: "companyId", label: "Company", type: "select", options: companies, initial: e?.company_id },
    { name: "kind", label: "Group", type: "select", options: GROUPS, initial: e?.kind },
    { name: "rate", label: "Monthly gross (SF) or daily wage (VS), ₹", type: "kg", initial: e ? plain(e.rate) : "" },
    { name: "basic", label: "Basic + DA, ₹", type: "kg", optional: true, initial: plain(e?.basic), hint: "On the same footing. PF and ESI are worked out on it. Empty means half of the pay." },
    { name: "hasPf", label: "PF", type: "select", options: YES_NO, initial: e && !e.has_pf ? "no" : "yes" },
    { name: "hasEsi", label: "ESI", type: "select", options: YES_NO, initial: e && !e.has_esi ? "no" : "yes" },
    { name: "joinedOn", label: "Date of joining", type: "date", initial: e?.joined_on ?? "" },
    { name: "leftOn", label: "Date of leaving", type: "date", optional: true, initial: e?.left_on ?? "" },
    { name: "department", label: "Department", optional: true, initial: e?.department ?? "" },
    { name: "designation", label: "Designation", optional: true, initial: e?.designation ?? "" },
    { name: "bankAccount", label: "Bank account", optional: true, initial: e?.bank_account ?? "" },
    { name: "ifsc", label: "IFSC", optional: true, initial: e?.ifsc ?? "" },
    { name: "uan", label: "UAN (PF)", optional: true, initial: e?.uan ?? "" },
    { name: "esicNo", label: "ESI number", optional: true, initial: e?.esic_no ?? "" },
  ];
  const body = ({ hasPf, hasEsi, ...v }: Values) => ({ ...v, hasPf: hasPf === "yes", hasEsi: hasEsi === "yes" });
  const create = () => open({ title: "New employee", action: "hr/save-employee", button: "Add", done: "Employee added", wide: true, fields: fields(), body: (v) => ({ ...body(v), id: null }) });
  const change = (e: Row) => open({
    title: `Change ${e.name}`, action: "hr/save-employee", button: "Save", done: "Employee saved", wide: true,
    about: me.is_management ? undefined : "Only Management changes the pay and Basic + DA.",
    fields: [...fields(e), ...(me.is_management ? [{ name: "reason", label: "Why the pay changes", optional: true } as Field] : [])],
    body: (v) => ({ ...body(v), id: e.id }),
  });
  const paste = () => open({
    title: "Paste employees from a sheet", action: "hr/import-employees", button: "Add them all", done: "Employees added", wide: true,
    about: <>Copy the cells and paste them. Columns, in this order: <b>code, company, name, SF or VS, department, designation, date of joining, gross or daily wage, Basic + DA, PF Yes/No, ESI Yes/No, bank account, IFSC</b>. All rows are added, or none.</>,
    fields: [{ name: "text", label: "Rows", type: "paste" }],
    body: (v) => ({ rows: pasted(v.text!) }),
  });
  useStart({ employee: runsHr(me) && companies.length > 0 && create });
  return (
    <Panel action={<>{find}<Button onClick={paste}><ClipboardPaste size={16} aria-hidden />Paste from a sheet</Button><Button tone="main" onClick={create}><Plus size={16} aria-hidden />New employee</Button></>}>
      <Table head={["Person", "Company", "Group", { n: "Pay" }, "PF and ESI", "Joined", ""]} empty={data.employees!.length ? "Nobody matches." : "No employee yet. Add one, or paste them from the sheet."}>
        {rows.map((e) => (
          <tr key={e.id} className={e.left_on ? "text-soft" : ""}>
            <td className="font-medium">{e.name}
              <span className="block text-xs font-normal text-soft">{[e.emp_code, e.department].filter(Boolean).join(" · ")}</span>
              {e.below_minimum && <Badge tone="bad">Below minimum wage</Badge>}
              {e.left_on && <Badge>Left {day(e.left_on)}</Badge>}
            </td>
            <td>{e.company}</td>
            <td>{e.kind}</td>
            <td className="num whitespace-nowrap">{rs(e.rate)}<span className="block text-xs text-soft">a {e.kind === "SF" ? "month" : "day"}</span></td>
            <td className="whitespace-nowrap">{[e.has_pf && "PF", e.has_esi && "ESI"].filter(Boolean).join(", ") || "Neither"}
              {e.over_esi_ceiling && <span className="block"><Badge tone="warn">Above the ESI ceiling</Badge></span>}
            </td>
            <td className="whitespace-nowrap">{day(e.joined_on)}</td>
            <td className="text-right"><Button small aria-label={`Change ${e.name}`} onClick={() => change(e)}><Pencil size={14} aria-hidden />Change</Button></td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}

// -------------------------------------------------------------- salary rules

function Rules({ data, open }: ScreenProps) {
  const { me } = useMe();
  const s = data.rules![0]!;
  const fields = (c?: Row): Field[] => [
    { name: "name", label: "Company name", initial: c?.name ?? "" },
    { name: "code", label: "Short code", initial: c?.code ?? "", hint: "Used when pasting employees." },
    { name: "hasPf", label: "Registered for PF", type: "select", options: YES_NO, initial: c && !c.has_pf ? "no" : "yes" },
    { name: "hasEsi", label: "Registered for ESI", type: "select", options: YES_NO, initial: c && !c.has_esi ? "no" : "yes" },
  ];
  const company = (v: Values) => ({ name: v.name, code: v.code, hasPf: v.hasPf === "yes", hasEsi: v.hasEsi === "yes" });
  const add = () => open({ title: "New company", action: "hr/save-company", button: "Add", done: "Company added", fields: fields(), body: (v) => ({ ...company(v), id: null, active: true }) });
  const change = (c: Row) => open({
    title: `Change ${c.name}`, action: "hr/save-company", button: "Save", done: "Company saved",
    fields: [...fields(c), { name: "active", label: "In use", type: "select", options: YES_NO, initial: c.is_active ? "yes" : "no" }],
    body: (v) => ({ ...company(v), id: c.id, active: v.active === "yes" }),
  });
  const RULES: [string, string, string, string][] = [
    ["pfPct", "pf_pct", "PF, employee share %", ""], ["pfCeiling", "pf_ceiling", "PF wage ceiling, ₹ a month", ""],
    ["esiPct", "esi_pct", "ESI, employee share %", ""], ["esiCeiling", "esi_ceiling", "ESI wage ceiling, ₹ a month", ""],
    ["ptAmount", "pt_amount", "Professional tax, ₹ a month", ""], ["ptFrom", "pt_from", "Professional tax from earnings of, ₹", ""],
    ["advancePct", "advance_pct", "Largest advance, % of a month's pay", ""],
    ["minDailyWage", "min_daily_wage", "Minimum wage, ₹ a day", "Only Management sees it, and who is below it. It never changes anyone's pay or attendance."],
  ];
  const shown = RULES.filter(([name]) => me.is_management || name !== "minDailyWage");
  const rules = () => open({
    title: "Change the salary rules", about: "Salaries that are not approved yet are worked out again. Approved months stay as they are.",
    action: "hr/save-rules", button: "Save", done: "Rules saved", wide: true,
    fields: RULES.map(([name, column, label, hint]) => ({ name, label, type: "kg" as const, optional: name === "minDailyWage", initial: plain(s[column]), hint: hint || undefined })),
    body: (v) => v,
  });
  return (
    <>
      <Panel title="Companies" action={me.is_management && <Button onClick={add}><Plus size={16} aria-hidden />New company</Button>}>
        <Table head={["Company", "Code", "PF", "ESI", ""]} empty="">
          {data.companies!.map((c) => (
            <tr key={c.id} className={c.is_active ? "" : "text-soft"}>
              <td className="font-medium">{c.name}{!c.is_active && <span className="ml-2"><Badge>Not in use</Badge></span>}</td>
              <td>{c.code}</td><td>{c.has_pf ? "Yes" : "No"}</td><td>{c.has_esi ? "Yes" : "No"}</td>
              <td className="text-right">{me.is_management && <Button small aria-label={`Change ${c.name}`} onClick={() => change(c)}><Pencil size={14} aria-hidden />Change</Button>}</td>
            </tr>
          ))}
        </Table>
      </Panel>
      <Panel title="Rules" note="Pay a day is the monthly gross ÷ 26. Daily wage is paid by the hour, 8 to a day." action={me.is_management && <Button onClick={rules}><Pencil size={14} aria-hidden />Change the rules</Button>}>
        <Table head={["Rule", { n: "Figure" }]} empty="">
          {shown.map(([name, column, label]) => (
            <tr key={name}><td>{label}</td><td className="num font-semibold">{s[column] == null ? "Not set" : plain(s[column])}</td></tr>
          ))}
        </Table>
      </Panel>
    </>
  );
}

const screens: Screen[] = [
  { name: "Salaries", Component: Salaries, lists: ["hr/runs"] },
  { name: "Attendance", Component: Attendance, lists: ["hr/companies", "hr/runs"] },
  { name: "Advances", Component: Advances, lists: ["hr/advances"] },
  { name: "Employees", Component: Employees, lists: ["hr/employees", "hr/companies"] },
  { name: "Salary rules", Component: Rules, lists: ["hr/rules", "hr/companies"] },
];

export const HrModule = () => <ModulePage code="hr" screens={screens} />;
