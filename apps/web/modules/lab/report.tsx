"use client";
// The QC report that goes with the material. Only a passed report, or one released on deviation, is printed.
import { Printer } from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { getList, kg, type Row } from "../../shared/lib";
import { Button } from "../../shared/ui";
import { howOf, lotOf, num, printable, specOf } from "./common";

const date = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });

export function QcReport() {
  const { id } = useParams<{ id: string }>();
  const [found, setFound] = useState<{ r?: Row; tests: Row[] }>();
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    const at = encodeURIComponent(id);
    void Promise.all([getList(`lab/report?id=${at}`), getList(`lab/request-tests?id=${at}`)]).then(([r, tests]) => setFound({ r: r[0], tests }), (e: Error) => setFailed(e.message));
  }, [id]);
  if (failed) return <p role="alert" className="p-8 text-center text-bad">{failed}</p>;
  if (!found) return <p className="p-8 text-center text-soft">Loading…</p>;
  const { r, tests } = found;
  if (!r) return <p className="p-8 text-center text-soft">There is no such request.</p>;
  if (!printable(r) || !tests.length) return <p className="p-8 text-center text-soft">There is no report to print for {r.request_no}. Only a passed Final or Purchase QC has one.</p>;
  const facts: [string, string | null][] = [
    ["Product", r.item_name], ["Product code", r.item_code], ["Lot / batch no.", lotOf(r)], ["Quantity", r.qty_kg && `${kg(r.qty_kg)} kg`], ["Supplier", r.supplier], ["Reference", r.reference],
  ];
  return (
    <div className="mx-auto w-full max-w-[56rem] print:max-w-none">
      <div className="mb-4 flex justify-end print:hidden"><Button tone="main" onClick={() => window.print()}><Printer size={16} aria-hidden />Print or save as PDF</Button></div>
      <article className="rounded-lg border border-line bg-white p-5 sm:p-8 print:rounded-none print:border-0 print:p-0">
        <header className="flex items-start justify-between gap-6 border-b-2 border-ink pb-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/ray-logo.png" alt="RAY Masterbatches & Compounds" className="h-16 w-auto" />
          <div className="text-right">
            <h1 className="text-xl font-semibold">Quality Control Report</h1>
            <p>{r.request_no}{r.revision > 0 && `, Revision ${r.revision}`}</p>
            <p className="text-soft">{date.format(new Date(r.released_at ?? r.locked_at))}</p>
          </div>
        </header>
        <dl className="my-5 grid grid-cols-2 gap-x-8 gap-y-2">
          {facts.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt className="text-soft">{k}</dt><dd className="font-semibold">{v}</dd></div>)}
        </dl>
        <table className="w-full border-collapse [&_td]:border [&_td]:border-line [&_td]:px-2 [&_td]:py-1.5 [&_th]:border [&_th]:border-line [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-medium">
          <thead><tr><th>Test</th><th>Unit</th><th>Specification</th><th>Result</th><th>Method</th></tr></thead>
          <tbody>
            {tests.map((t) => (
              <tr key={t.id}>
                <td>{t.test}{howOf(t) && <span className="block text-xs text-soft">{howOf(t)}</span>}</td><td>{t.unit ?? "–"}</td><td>{specOf({ ...t, unit: null })}</td>
                <td className="font-semibold">{t.spec_type === "judged" ? (t.final_ok ? "Passes" : "Does not pass") : num(t.final_value)}{t.passed === false && " *"}</td><td>{t.method ?? "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {r.status === "released"
          ? <p className="mt-5 border-2 border-ink p-2 text-center font-semibold">* Outside the specification. Accepted on deviation.</p>
          : <p className="mt-5">The material above was tested and meets the specification shown.</p>}
        {r.filler_free && <section className="mt-5 border border-ink p-3"><h2 className="font-semibold">Filler Free Certification</h2><p>We certify that this product is free of filler.</p></section>}
        <div className="mt-16 flex justify-end"><div className="min-w-56 border-t border-ink pt-2"><p className="font-semibold">{r.locked_by_name}</p><p className="text-soft">For Quality Control, {date.format(new Date(r.locked_at))}</p></div></div>
      </article>
    </div>
  );
}
