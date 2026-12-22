"use client";
// The paper the driver shows at the gate. Printed once the dispatch is invoiced.
import { Printer } from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { day, getList, kg, time, type Row } from "../../shared/lib";
import { Button } from "../../shared/ui";

export function GatePassPrint() {
  const { id } = useParams<{ id: string }>();
  const [rows, setRows] = useState<Row[]>();
  const [failed, setFailed] = useState<string>();
  useEffect(() => void getList(`sales/gate-pass?id=${encodeURIComponent(id)}`).then(setRows, (e: Error) => setFailed(e.message)), [id]);
  if (failed) return <p role="alert" className="p-8 text-center text-bad">{failed}</p>;
  if (!rows) return <p className="p-8 text-center text-soft">Loading…</p>;
  const d = rows[0];
  if (!d) return <p className="p-8 text-center text-soft">There is no such dispatch.</p>;
  const ready = ["invoiced", "gone"].includes(d.status);
  return (
    <div className="mx-auto w-full max-w-[56rem] print:max-w-none">
      <div className="mb-4 flex justify-end print:hidden"><Button tone="main" onClick={() => window.print()} disabled={!ready}><Printer size={16} aria-hidden />Print</Button></div>
      <article className="rounded-lg border border-line bg-white p-5 sm:p-8 print:rounded-none print:border-0 print:p-0">
        <header className="flex items-start justify-between gap-6 border-b-2 border-ink pb-4">
          <div>
            <p className="text-xl font-semibold">Ray Masterbatches & Compounds</p>
            <h1 className="text-base">Gate pass, {d.unit}</h1>
            {d.unit_address && <p className="text-soft">{d.unit_address}</p>}
          </div>
          <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1">
            <dt className="text-soft">Dispatch</dt><dd className="font-semibold">{d.dispatch_no}</dd>
            <dt className="text-soft">Invoice</dt><dd>{d.invoice_no ?? "–"}{d.invoice_date && `, ${day(d.invoice_date)}`}</dd>
            {d.eway_bill_no && <><dt className="text-soft">E-way bill</dt><dd>{d.eway_bill_no}</dd></>}
            <dt className="text-soft">Order</dt><dd>{d.so_no}</dd>
          </dl>
        </header>
        {!ready && <p className="mt-4 border-2 border-bad p-2 text-center font-semibold text-bad">Not invoiced yet. This vehicle may not leave.</p>}
        {d.status === "gone" && <p className="mt-4 border-2 border-ink p-2 text-center font-semibold">Left the gate: {d.gate_pass_no}, {time(d.gone_at)}, checked by {d.let_out_by}</p>}
        <div className="my-5 grid grid-cols-2 gap-6">
          <div><p className="text-soft">To</p><p className="font-semibold">{d.party}</p><p>{[d.city, d.state].filter(Boolean).join(", ")}</p>{d.gstin && <p>GSTIN {d.gstin}</p>}</div>
          <div><p className="text-soft">Vehicle</p><p className="text-lg font-semibold">{d.vehicle_no}</p><p>{[d.driver_name, d.driver_phone].filter(Boolean).join(", ")}</p>
            <p>{[d.transporter, d.lr_no && `LR ${d.lr_no}`].filter(Boolean).join(", ")}</p></div>
        </div>
        <table className="w-full border-collapse [&_td]:border [&_td]:border-line [&_td]:px-2 [&_td]:py-1.5 [&_th]:border [&_th]:border-line [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-medium">
          <thead><tr><th>Product</th><th>Lot no.</th><th className="num">Bags</th><th className="num">Loose kg</th><th className="num">Kg</th></tr></thead>
          <tbody>
            {rows.filter((l) => l.line_id).map((l) => (
              <tr key={l.line_id}><td>{l.item_name}<span className="block text-xs text-soft">{l.item_code}</span></td><td>{l.lot_no}</td>
                <td className="num">{l.bags}</td><td className="num">{kg(l.loose_kg)}</td><td className="num font-semibold">{kg(l.kg)}</td></tr>
            ))}
            <tr className="font-semibold"><td colSpan={2}>Total</td><td className="num">{d.loaded_bags}</td><td /><td className="num">{kg(d.loaded_kg)}</td></tr>
          </tbody>
        </table>
        <div className="mt-20 grid grid-cols-3 gap-10">
          <div className="border-t border-ink pt-2"><p>Loaded by</p><p className="font-semibold">{d.loaded_by}</p></div>
          <div className="border-t border-ink pt-2"><p>Driver</p><p className="text-soft">Signature</p></div>
          <div className="border-t border-ink pt-2"><p>Security</p><p className="font-semibold">{d.let_out_by ?? ""}</p></div>
        </div>
      </article>
    </div>
  );
}
