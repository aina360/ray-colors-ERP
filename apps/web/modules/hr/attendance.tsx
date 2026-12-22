"use client";
// The month's sheet HR fills: days or hours, what else to take off, and any adjustment with its reason.
import { Save } from "lucide-react";
import { useEffect, useState } from "react";
import type { Row } from "../../shared/lib";
import { LoadState, useLists, type ScreenProps } from "../../shared/module-page";
import { Select } from "../../shared/pickers";
import { Button, inputClass, Panel, Table } from "../../shared/ui";
import { GROUP, has, monthOf, months, plain, rs } from "./common";

type Column = { key: string; label: string; wide?: boolean };
const MONEY: Column[] = [{ key: "loan_emi", label: "Loan EMI" }, { key: "tds", label: "TDS" }, { key: "adjustment", label: "Adjust + or −" }, { key: "remark", label: "Why adjusted", wide: true }];
const COLUMNS: Record<string, Column[]> = {
  SF: [{ key: "present", label: "Present" }, { key: "paid_leave", label: "Paid leave" }, { key: "unpaid_leave", label: "Unpaid leave" }, { key: "absent", label: "Absent" },
    { key: "holidays", label: "Holidays" }, { key: "short_leaves", label: "Short leaves" }, ...MONEY],
  VS: [{ key: "hours", label: "Hours" }, ...MONEY],
};
/** What the box shows for a saved value. A nought that was never typed stays empty. */
const saved = (row: Row, key: string) => (key === "remark" ? (row.remark ?? "") : row.line_id && Number(row[key]) !== 0 ? plain(row[key]) : "");

export function Attendance(props: ScreenProps) {
  const companies = props.data.companies!.filter((c) => c.is_active);
  // Opened from a salary: the address says which.
  const [from, fromMonth, fromGroup] = (props.record ?? "").split("~");
  const [company, setCompany] = useState(from || companies[0]?.id);
  const [month, setMonth] = useState(fromMonth || months()[0]!);
  const [group, setGroup] = useState(fromGroup || "SF");
  const choose = (label: string, value: string, set: (v: string) => void, options: [string, string][]) => (
    <div className="grid w-full gap-1 sm:w-52"><span className="text-xs font-medium text-soft">{label}</span>
      <Select label={label} value={value} options={options.map(([v, l]) => ({ value: v, label: l }))} onChange={set} />
    </div>
  );
  return (
    <>
      <Panel>
        <div className="flex flex-wrap gap-3 p-4">
          {choose("Company", company!, setCompany, companies.map((c) => [c.id, c.name]))}
          {choose("Month", month, setMonth, months().map((m) => [m, monthOf(m)]))}
          {choose("Group", group, setGroup, Object.entries(GROUP))}
        </div>
      </Panel>
      <Sheet key={`${company}|${month}|${group}`} {...props} company={company!} month={month} group={group} />
    </>
  );
}

function Sheet({ data, run, go, company, month, group }: ScreenProps & { company: string; month: string; group: string }) {
  const address = `hr/sheet?company=${company}&month=${month}&group=${group}`;
  const inner = useLists([address]);
  const { load } = inner;
  useEffect(() => void load(), [data.runs, load]);
  const rows = inner.data[address.slice(3)];
  const [typed, setTyped] = useState<Record<string, Record<string, string>>>({});
  const [reason, setReason] = useState("");
  // Once the saved figures arrive, they are what the boxes show.
  useEffect(() => { setTyped({}); setReason(""); }, [rows]);
  if (!rows) return <LoadState ready={false} failed={inner.failed} retry={load} />;

  const salary = data.runs!.find((r) => r.company_id === company && r.kind === group && r.month.startsWith(month));
  const locked = !!salary && salary.status !== "draft";
  const columns = COLUMNS[group]!;
  const value = (row: Row, key: string) => typed[row.employee_id]?.[key] ?? saved(row, key);
  const entered = rows.filter((row) => row.line_id || columns.some((c) => value(row, c.key)));
  const changed = Object.keys(typed).length > 0;
  const save = () => run("hr/save-attendance", {
    companyId: company, month, kind: group, reason,
    rows: entered.map((row) => ({ employee_id: row.employee_id, ...Object.fromEntries(columns.map((c) => [c.key, value(row, c.key)])) })),
  }, "Saved and worked out");

  return (
    <Panel
      title={`${entered.length} of ${rows.length} entered`}
      note={locked ? "This salary is with Management or approved, so it cannot be changed here." : salary?.return_note ? <span className="text-bad">Returned: {salary.return_note}</span> : "Save works the salary out. Submit it from the salary when everyone is in."}
      action={<>
        {salary && <Button onClick={() => go("Salaries", salary.id)}>{salary.status === "draft" ? "Check and submit" : "Open the salary"}</Button>}
        {!locked && <Button tone="main" disabled={!changed} onClick={save}><Save size={16} aria-hidden />Save</Button>}
      </>}>
      {salary?.submitted_at && !locked && changed && (
        <label className="grid gap-1 px-4 py-3">
          <span className="font-medium">Why are you changing what was submitted?</span>
          <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      )}
      <Table head={["Person", ...columns.map((c) => c.label)]} empty="Nobody of this company and group was working that month. Add them under Employees.">
        {rows.map((row) => (
          <tr key={row.employee_id}>
            <td className="font-medium whitespace-nowrap">{row.name}
              <span className="block text-xs font-normal text-soft">{row.emp_code}{has(row.advance) && ` · advance ${rs(row.advance)}`}</span>
              {row.line_id && <span className="block text-xs">Net {rs(row.net)}</span>}
            </td>
            {columns.map((c) => (
              <td key={c.key}>
                <input
                  aria-label={`${c.label} of ${row.name}`} inputMode={c.wide ? "text" : "decimal"} autoComplete="off" disabled={locked} value={value(row, c.key)}
                  onChange={(e) => setTyped((t) => ({ ...t, [row.employee_id]: { ...t[row.employee_id], [c.key]: e.target.value } }))}
                  className={`${inputClass} !px-2 !py-1.5 disabled:bg-page ${c.wide ? "min-w-40" : "!w-16"}`} />
              </td>
            ))}
          </tr>
        ))}
      </Table>
    </Panel>
  );
}
