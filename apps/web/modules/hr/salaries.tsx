"use client";
// The salary of a month: the list, one company's sheet with its approval and payment, and the payslips.
import { ArrowLeft, Check, IndianRupee, Printer, Send, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { time, type Row } from "../../shared/lib";
import { LoadState, useLists, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, Panel, Table } from "../../shared/ui";
import { paysSalaries, runsHr } from "../registry";
import { GROUP, has, monthOf, plain, rs, RunStatus } from "./common";

const title = (r: Row) => `${r.company}, ${r.kind}, ${monthOf(r.month)}`;

export function Salaries(props: ScreenProps) {
  const r = props.record && props.data.runs!.find((x) => x.id === props.record);
  return r ? <OneRun {...props} r={r} /> : <RunList {...props} />;
}

function RunList({ data, go }: ScreenProps) {
  const { me } = useMe();
  return (
    <Panel action={runsHr(me) && <Button tone="main" onClick={() => go("Attendance")}>Enter attendance</Button>}>
      <Table head={["Month", "Company", "Group", { n: "People" }, { n: "Net pay" }, "Status", ""]}
        empty={runsHr(me) ? "No salary yet. Add the employees, then enter a month's attendance." : "No salary has been approved yet."}>
        {data.runs!.map((r) => (
          <tr key={r.id}>
            <td className="font-semibold whitespace-nowrap">{monthOf(r.month)}</td>
            <td>{r.company}</td>
            <td>{r.kind}</td>
            <td className="num">{r.people}</td>
            <td className="num font-semibold">{rs(r.net_total)}</td>
            <td><RunStatus r={r} />{r.adjusted > 0 && <span className="ml-2"><Badge tone="warn">{r.adjusted} adjusted</Badge></span>}</td>
            <td className="text-right"><Button small aria-label={`Open ${title(r)}`} onClick={() => go("Salaries", r.id)}>Open</Button></td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}

const days = (l: Row) => {
  if (l.kind === "VS") return `${plain(l.hours)} hours`;
  const parts = [`${plain(l.present)} present`];
  if (has(l.paid_leave)) parts.push(`${plain(l.paid_leave)} paid leave`);
  if (has(l.holidays)) parts.push(`${plain(l.holidays)} holiday`);
  if (has(l.unpaid_leave)) parts.push(`${plain(l.unpaid_leave)} unpaid leave`);
  if (has(l.absent)) parts.push(`${plain(l.absent)} absent`);
  if (l.short_leaves) parts.push(`${l.short_leaves} short leave`);
  return parts.join(", ");
};
/** Every deduction that is not nothing, in the order it is printed. */
const cuts = (l: Row): [string, string][] => ([["Unauthorised absence", l.absence_cut], ["PF", l.pf], ["ESI", l.esi], ["Professional tax", l.pt],
  ["TDS", l.tds], ["Loan EMI", l.loan_emi], ["Advance", l.advance], ["Owed from last month", l.brought_forward]] as [string, string][]).filter(([, v]) => has(v));

function OneRun({ data, open, go, r }: ScreenProps & { r: Row }) {
  const { me } = useMe();
  const [slips, setSlips] = useState(false);
  const inner = useLists([`hr/lines?run=${r.id}`, ...(runsHr(me) ? [`hr/changes?run=${r.id}`] : [])]);
  const { load } = inner;
  // Whatever was just done on this page, fetch the lines again.
  useEffect(() => void load(), [data.runs, load]);
  const lines = inner.data[`lines?run=${r.id}`];
  const changes = inner.data[`changes?run=${r.id}`] ?? [];
  if (!lines) return <LoadState ready={false} failed={inner.failed} retry={load} />;
  if (slips) return <Payslips r={r} lines={lines} close={() => setSlips(false)} />;

  const unpaid = lines.filter((l) => !l.paid_on && Number(l.net) > 0);
  const step = (verb: string, action: string, about: string, done: string) =>
    open({ title: `${verb} ${title(r)}`, about, action, button: verb, done, fields: [], body: () => ({ id: r.id }) });
  const sendBack = () => open({
    title: `Return ${title(r)} to HR`, action: "hr/return", button: "Return it", done: "Returned to HR", danger: true,
    fields: [{ name: "note", label: "What should be looked at", type: "note" }], body: (v) => ({ ...v, id: r.id }),
  });
  const pay = () => open({
    title: `Mark ${title(r)} paid`, about: "Untick anyone who was not paid this time.", action: "hr/mark-paid", button: "Mark paid", done: "Marked paid", wide: true,
    fields: [
      { name: "ids", label: "Who was paid", type: "checks", initial: unpaid.map((l) => l.id).join(","), options: unpaid.map((l) => ({ value: l.id, label: `${l.name} ${rs(l.net)}` })) },
      { name: "paidOn", label: "Paid on", type: "date", initial: new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10) },
      { name: "mode", label: "How", type: "select", options: ["Bank", "Cash", "Cheque", "UPI"].map((m) => ({ value: m, label: m })) },
      { name: "reference", label: "Reference, such as the bank UTR", optional: true },
    ],
    body: ({ ids, ...v }) => ({ ...v, ids: ids ? ids.split(",") : [] }),
  });

  return (
    <>
      <Panel title={title(r)} note={<>
        <RunStatus r={r} /> {r.people} {r.people === 1 ? "person" : "people"}, net pay <b className="text-ink">{rs(r.net_total)}</b>
        {r.submitted_by_name && <> · submitted by {r.submitted_by_name}, {time(r.submitted_at)}</>}
        {r.approved_by_name && <> · approved by {r.approved_by_name}, {time(r.approved_at)}</>}
        {r.status === "draft" && r.return_note && <span className="block text-bad">Returned: {r.return_note}</span>}
        {r.negative > 0 && <span className="block text-warn">{r.negative} would get less than nothing. It is taken from the next month.</span>}
      </>} action={<>
        <Button onClick={() => go("Salaries")}><ArrowLeft size={16} aria-hidden />All salaries</Button>
        {r.status === "draft" && runsHr(me) && <Button onClick={() => go("Attendance", `${r.company_id}~${r.month.slice(0, 7)}~${r.kind}`)}>Attendance</Button>}
        {r.status === "draft" && runsHr(me) && <Button tone="main" onClick={() => step("Submit", "hr/submit", "Management checks it and approves. You cannot change it unless they return it.", "Sent to Management")}><Send size={16} aria-hidden />Submit</Button>}
        {r.status === "submitted" && me.is_management && <Button onClick={sendBack}><Undo2 size={16} aria-hidden />Return</Button>}
        {r.status === "submitted" && me.is_management && <Button tone="main" onClick={() => step("Approve", "hr/approve", `Net pay ${rs(r.net_total)} for ${r.people}. After approval nothing in this month can be changed.`, "Approved and locked")}><Check size={16} aria-hidden />Approve</Button>}
        {r.status === "approved" && <Button onClick={() => setSlips(true)}><Printer size={16} aria-hidden />Payslips</Button>}
        {unpaid.length > 0 && r.status === "approved" && paysSalaries(me) && <Button tone="main" onClick={pay}><IndianRupee size={16} aria-hidden />Mark paid</Button>}
      </>}>
        <Table head={["Person", "Attendance", { n: "Earned" }, "Deductions", { n: "Adjustment" }, { n: "Net pay" }, "Paid"]} empty="No attendance is entered.">
          {lines.map((l) => (
            <tr key={l.id} className={has(l.adjustment) ? "bg-warn-soft/50" : ""}>
              <td className="font-medium">{l.name}
                <span className="block text-xs font-normal text-soft">{[l.emp_code, l.department].filter(Boolean).join(" · ")}</span>
                {l.changes > 0 && <Badge tone="warn">Changed after submitting</Badge>}
              </td>
              <td>{days(l)}</td>
              <td className="num">{rs(l.earned)}</td>
              <td className="text-xs">{cuts(l).map(([n, v]) => <span key={n} className="block whitespace-nowrap">{n} {rs(v)}</span>)}{cuts(l).length === 0 && "–"}</td>
              <td className="num">{has(l.adjustment) ? <><b>{rs(l.adjustment)}</b><span className="block text-left text-xs text-soft">{l.remark}</span></> : "–"}</td>
              <td className={`num font-semibold ${Number(l.net) < 0 ? "text-bad" : ""}`}>{rs(l.net)}</td>
              <td className="whitespace-nowrap">{l.paid_on ? <>{l.paid_mode}<span className="block text-xs text-soft">{l.paid_ref}</span></> : "–"}</td>
            </tr>
          ))}
        </Table>
      </Panel>
      {changes.length > 0 && (
        <Panel title="Changed after it was first submitted">
          <Table head={["Person", "What", "Was", "Now", "Why", "By"]} empty="">
            {changes.map((c) => (
              <tr key={c.id}>
                <td className="font-medium">{c.name}</td><td>{c.what}</td><td>{c.old_value ?? "–"}</td><td className="font-semibold">{c.new_value ?? "–"}</td>
                <td>{c.reason}</td><td className="whitespace-nowrap">{c.changed_by}<span className="block text-xs text-soft">{time(c.changed_at)}</span></td>
              </tr>
            ))}
          </Table>
        </Panel>
      )}
    </>
  );
}

function Payslips({ r, lines, close }: { r: Row; lines: Row[]; close: () => void }) {
  const line = (name: string, value: string) => <tr key={name}><td className="py-0.5">{name}</td><td className="num py-0.5">{value}</td></tr>;
  return (
    <>
      <div className="flex justify-end gap-2 print:hidden">
        <Button onClick={close}><ArrowLeft size={16} aria-hidden />Back</Button>
        <Button tone="main" onClick={() => window.print()}><Printer size={16} aria-hidden />Print</Button>
      </div>
      {lines.map((l) => (
        <section key={l.id} aria-label={`Payslip of ${l.name}`} className="break-inside-avoid rounded-xl border border-line bg-panel p-5 print:rounded-none">
          <h2 className="text-base font-semibold">{r.company}: salary for {monthOf(r.month)}</h2>
          <p className="text-soft">{l.name} · {l.emp_code}{l.designation && ` · ${l.designation}`} · {GROUP[r.kind as "SF" | "VS"]}</p>
          <p className="text-soft">{days(l)}{l.bank_account && ` · Bank account ${l.bank_account}`}</p>
          <table className="mt-3 w-full max-w-md border-collapse [&_td]:border-t [&_td]:border-line">
            <tbody>
              {line("Earned", rs(l.earned))}
              {cuts(l).map(([n, v]) => line(`Less: ${n}`, rs(v)))}
              {has(l.adjustment) && line(`Adjustment: ${l.remark}`, rs(l.adjustment))}
              {has(l.round_off) && line("Rounding", rs(l.round_off))}
              <tr className="font-semibold"><td className="py-1">Net pay</td><td className="num py-1">{rs(l.net)}</td></tr>
            </tbody>
          </table>
        </section>
      ))}
    </>
  );
}
