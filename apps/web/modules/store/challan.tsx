"use client";
// The paper that travels with a transfer. Printed from the browser.
import { Printer } from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { day, getList, kg, type Row } from "../../shared/lib";
import { Button } from "../../shared/ui";

export function Challan() {
  const { id } = useParams<{ id: string }>();
  const [rows, setRows] = useState<Row[]>();
  const [failed, setFailed] = useState<string>();
  useEffect(() => void getList(`store/challan?id=${encodeURIComponent(id)}`).then(setRows, (e: Error) => setFailed(e.message)), [id]);
  if (failed) return <p role="alert" className="p-8 text-center text-bad">{failed}</p>;
  if (!rows) return <p className="p-8 text-center text-soft">Loading…</p>;
  const c = rows[0];
  if (!c) return <p className="p-8 text-center text-soft">There is no such challan.</p>;
  const lines = rows.filter((r) => r.line_status !== "cancelled");
  return (
    <div className="mx-auto w-full max-w-[56rem] print:max-w-none">
      <div className="mb-4 flex justify-end print:hidden"><Button tone="main" onClick={() => window.print()}><Printer size={16} aria-hidden />Print</Button></div>
      <article className="rounded-lg border border-line bg-white p-5 sm:p-8 print:rounded-none print:border-0 print:p-0">
        <header className="flex items-start justify-between gap-6 border-b-2 border-ink pb-4">
          <div>
            <p className="text-xl font-semibold">Ray Colors</p>
            <h1 className="text-base">Godown transfer challan</h1>
          </div>
          <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1">
            <dt className="text-soft">Challan no.</dt><dd className="font-semibold">{c.challan_no}</dd>
            <dt className="text-soft">Date</dt><dd>{day(c.challan_date)}</dd>
            <dt className="text-soft">Vehicle</dt><dd>{c.vehicle_no ?? "–"}</dd>
          </dl>
        </header>
        {c.status === "cancelled" && <p className="mt-4 border-2 border-bad p-2 text-center font-semibold text-bad">Cancelled</p>}
        <div className="my-5 grid grid-cols-2 gap-6">
          <div><p className="text-soft">From</p><p className="font-semibold">{c.from_godown}</p><p>{c.from_address}</p></div>
          <div><p className="text-soft">To</p><p className="font-semibold">{c.to_godown}</p><p>{c.to_address}</p></div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse [&_td]:border [&_td]:border-line [&_td]:px-2 [&_td]:py-1.5 [&_th]:border [&_th]:border-line [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-medium">
            <thead><tr><th>Item</th><th>Pool</th><th>Lot no.</th><th>From bay</th><th>To bay</th><th className="num">Bags</th><th className="num">Loose kg</th><th className="num">Kg</th></tr></thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.line_id}>
                  <td>{l.item_name}<span className="block text-xs text-soft">{l.item_code}</span></td>
                  <td>{l.pool}</td><td>{l.lot_no}</td><td>{l.from_bay}</td><td>{l.dest_bay}</td>
                  <td className="num">{l.sent_bags}</td><td className="num">{kg(l.sent_loose_kg)}</td><td className="num font-semibold">{kg(l.sent_kg)}</td>
                </tr>
              ))}
              <tr className="font-semibold"><td colSpan={5}>Total</td><td className="num">{c.total_bags ?? 0}</td><td /><td className="num">{kg(c.total_kg)}</td></tr>
            </tbody>
          </table>
        </div>
        <p className="mt-4"><span className="text-soft">Reason:</span> {c.reason}</p>
        <div className="mt-20 grid grid-cols-2 gap-16">
          <div className="border-t border-ink pt-2"><p>Sent by</p><p className="font-semibold">{c.sent_by}</p><p className="text-soft">{c.sent_by_position}</p></div>
          <div className="border-t border-ink pt-2"><p>Received by</p><p className="text-soft">Name, position and date</p></div>
        </div>
      </article>
    </div>
  );
}
