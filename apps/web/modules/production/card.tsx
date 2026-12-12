"use client";
// The job card: one work order on paper, for the floor. Printed from the browser.
import { ArrowLeft, Printer } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { day, getList, isZero, kg, rupees, time, type Row } from "../../shared/lib";
import { Logo } from "../../shared/mark";
import { Badge, Button } from "../../shared/ui";
import { poolName, standing } from "./register";

const grid = "w-full border-collapse [&_td]:border [&_td]:border-line [&_td]:px-2 [&_td]:py-1.5 [&_th]:border [&_th]:border-line [&_th]:bg-page [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-medium";

export function JobCard() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<{ w?: Row; issues: Row[]; outputs: Row[]; changes: Row[] }>();
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    const q = `?id=${encodeURIComponent(id)}`;
    Promise.all(["card", "card-issues", "card-outputs", "card-changes"].map((n) => getList(`production/${n}${q}`)))
      .then(([card, issues, outputs, changes]) => setData({ w: card![0], issues: issues!, outputs: outputs!, changes: changes! }), (e: Error) => setFailed(e.message));
  }, [id]);
  if (failed) return <p role="alert" className="p-8 text-center text-bad">{failed}</p>;
  if (!data) return <p className="p-8 text-center text-soft">Loading…</p>;
  const { w, issues, outputs, changes } = data;
  if (!w) return <p className="p-8 text-center text-soft">There is no such work order.</p>;
  const s = standing(w);

  return (
    <div className="mx-auto w-full max-w-[60rem] print:max-w-none">
      <div className="mb-4 flex items-center justify-between gap-3 print:hidden">
        <Link href="/production/work-orders" className="inline-flex items-center gap-1.5 font-medium text-soft hover:text-ink"><ArrowLeft size={16} aria-hidden />Work orders</Link>
        <Button tone="main" onClick={() => window.print()}><Printer size={16} aria-hidden />Print</Button>
      </div>
      <article className="rounded-lg border border-line bg-white p-5 sm:p-8 print:rounded-none print:border-0 print:p-0">
        <header className="flex flex-wrap items-start justify-between gap-6 border-b-2 border-ink pb-4">
          <div className="flex items-center gap-4">
            <Logo className="h-14" />
            <div>
              <h1 className="text-lg font-semibold">Work order · Job card</h1>
              <p className="text-soft">{w.wo_no}</p>
            </div>
          </div>
          <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1">
            <dt className="text-soft">Lot number</dt><dd className="text-xl leading-6 font-semibold">{w.lot_no}</dd>
            <dt className="text-soft">Timestamp</dt><dd>{time(w.created_at)}</dd>
            <dt className="text-soft">Status</dt><dd><Badge tone={s.tone}>{s.label}</Badge></dd>
          </dl>
        </header>

        <dl className="my-5 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
          <Item label="Product code"><b>{w.product_code}</b><span className="block text-soft">{w.product_name}</span></Item>
          <Item label="Quantity required"><b>{kg(w.planned_kg)} kg</b></Item>
          <Item label="Rework qty from finished goods">{isZero(w.rework_kg) ? "–" : `${kg(w.rework_kg)} kg`}</Item>
          <Item label="Required by date">{day(w.target_date)}</Item>
        </dl>

        <div className="grid gap-3 sm:grid-cols-3">
          <Note label="Special production instruction">{w.production_note}</Note>
          <Note label="Special packing instruction">{w.packing_note}</Note>
          <Note label="Any special remarks">{w.remarks}</Note>
        </div>

        <h2 className="mt-6 mb-2 font-semibold">Production</h2>
        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-4">
          <Figure label="Completed till date" value={w.completed_kg} strong />
          <Figure label="Pending production" value={w.pending_kg} />
          <Figure label="Qty adjustment to complete" value={w.adjustment_kg} note={w.adjustment_reason} />
          <Figure label="Final pending" value={w.final_pending_kg} strong />
        </dl>

        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <section>
            <h2 className="mb-2 font-semibold">Material issued</h2>
            <div className="overflow-x-auto">
              <table className={grid}>
                <thead><tr><th>Material</th><th>From</th><th>Lot</th><th className="num">Used kg</th></tr></thead>
                <tbody>
                  {issues.length === 0 && <tr><td colSpan={4} className="text-center text-soft">Nothing issued yet.</td></tr>}
                  {issues.map((x) => (
                    <tr key={x.issue_id}>
                      <td>{x.item_name}<span className="block text-xs text-soft">{time(x.issued_at)} · {x.issued_by}</span></td>
                      <td>{poolName(x.pool)}</td><td>{x.lot_no}</td>
                      <td className="num">{kg(x.net_kg)}{!isZero(x.returned_kg) && <span className="block text-xs text-soft">{kg(x.returned_kg)} returned</span>}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <Sum label="Total RM issued" value={w.rm_issued_kg} cols={4} />
                  <Sum label="Total FG issued" value={w.fg_issued_kg} cols={4} />
                  <Sum label="Total washing issued" value={w.washing_issued_kg} cols={4} />
                  <Sum label="Total rejected used" value={w.rejection_used_kg} cols={4} />
                  {!isZero(w.other_issued_kg) && <Sum label="Chips, reusable, off batch" value={w.other_issued_kg} cols={4} />}
                  <Sum label="Total" value={w.issued_kg} cols={4} strong />
                </tfoot>
              </table>
            </div>
          </section>
          <section>
            <h2 className="mb-2 font-semibold">Production and material given back</h2>
            <div className="overflow-x-auto">
              <table className={grid}>
                <thead><tr><th>What</th><th>Put in</th><th className="num">Kg</th></tr></thead>
                <tbody>
                  {outputs.length === 0 && <tr><td colSpan={3} className="text-center text-soft">Nothing recorded yet.</td></tr>}
                  {outputs.map((o) => (
                    <tr key={o.movement_id}>
                      <td>{o.pool === "FG" ? "Produced" : `${poolName(o.pool)} given`}<span className="block text-xs text-soft">{time(o.moved_at)} · {o.recorded_by}</span></td>
                      <td>{o.godown_name} / {o.bay}</td>
                      <td className="num">{kg(o.qty_kg)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <Sum label="Completed (FG)" value={w.completed_kg} cols={3} />
                  <Sum label="Washing given" value={w.washing_given_kg} cols={3} />
                  <Sum label="Scrap added" value={w.scrap_added_kg} cols={3} />
                  <Sum label="Reusable given" value={w.reusable_given_kg} cols={3} />
                  {!isZero(w.other_given_kg) && <Sum label="Chips, off batch" value={w.other_given_kg} cols={3} />}
                  <Sum label="Total given back" value={w.given_kg} cols={3} strong />
                </tfoot>
              </table>
            </div>
          </section>
        </div>

        <div className="mt-6 flex flex-wrap items-baseline gap-x-8 gap-y-2 rounded-lg bg-page px-4 py-3">
          <p><span className="text-soft">Difference, material issued vs submitted back: </span><b>{isZero(w.issued_kg) ? "–" : `${kg(w.difference_kg)} kg`}</b></p>
          <p><span className="text-soft">%: </span><b>{w.difference_pct == null ? "–" : `${w.difference_pct}%`}</b></p>
          <p><span className="text-soft">Amount: </span><b>{w.difference_value == null ? "–" : rupees(w.difference_value)}</b></p>
        </div>

        {changes.length > 0 && (
          <section className="mt-6 print:break-inside-avoid">
            <h2 className="mb-2 font-semibold">Changes</h2>
            <div className="overflow-x-auto"><table className={grid}>
              <thead><tr><th>When</th><th>What</th><th>From</th><th>To</th><th>Reason</th></tr></thead>
              <tbody>
                {changes.map((c) => (
                  <tr key={c.id}><td className="whitespace-nowrap">{time(c.changed_at)}<span className="block text-xs text-soft">{c.changed_by}</span></td><td>{c.field}</td><td>{c.old_value ?? "–"}</td><td>{c.new_value ?? "–"}</td><td>{c.reason}</td></tr>
                ))}
              </tbody>
            </table></div>
          </section>
        )}

        <div className="mt-16 grid grid-cols-3 gap-4 sm:gap-8 print:break-inside-avoid">
          {["Production", "Store", "QC"].map((who) => <div key={who} className="border-t border-ink pt-2"><p>{who}</p><p className="text-soft">Name and date</p></div>)}
        </div>
      </article>
    </div>
  );
}

const Item = ({ label, children }: { label: string; children: ReactNode }) => <div><dt className="text-soft">{label}</dt><dd>{children}</dd></div>;
const Note = ({ label, children }: { label: string; children: string | null }) => (
  <div className="rounded-lg border border-line p-3"><p className="text-xs text-soft">{label}</p><p className="mt-0.5 whitespace-pre-line">{children || "–"}</p></div>
);
const Figure = ({ label, value, strong, note }: { label: string; value: string; strong?: boolean; note?: string | null }) => (
  <div className="bg-white px-3 py-2.5"><dt className="text-xs text-soft">{label}</dt><dd className={`tabular-nums ${strong ? "text-lg font-semibold" : ""}`}>{kg(value)} kg</dd>{note && <dd className="text-xs text-soft">{note}</dd>}</div>
);
const Sum = ({ label, value, cols, strong }: { label: string; value: string; cols: number; strong?: boolean }) => (
  <tr className={strong ? "font-semibold" : ""}><td colSpan={cols - 1}>{label}</td><td className="num">{isZero(value) && !strong ? "–" : kg(value)}</td></tr>
);
