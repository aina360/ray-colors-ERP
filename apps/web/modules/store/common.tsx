// Pieces several store screens share.
import { addKg, days, isZero, kg, rupees, type Row } from "../../shared/lib";
import { Badge, type Field, type Values } from "../../shared/ui";

export const packing: Field[] = [
  { name: "bags", label: "Bags", type: "bags", optional: true, hint: "Left empty, bags are worked out from the standard pack." },
];
export const reason: Field = { name: "reason", label: "Reason" };
export const spot = (r: Row) => `${r.godown_name} / ${r.sub_location_name}`;
export const bayOptions = (places: Row[]) => places.map((b) => ({ value: b.id as string, label: `${b.godown_name} / ${b.name}` }));

/** What was typed into a PickTable: one line for each location with kg against it. */
export const picked = (v: Values) =>
  Object.keys(v).filter((k) => k.startsWith("kg:") && v[k]!.trim()).map((k) => {
    const id = k.slice(3);
    return { location_id: id, kg: v[k]!.trim(), bags: v[`bags:${id}`] ?? "" };
  });

/** Places a lot sits, each with room to enter kg and bags. Kept in the order the database gives: non-moving, then oldest. */
export function PickTable({ rows, values, set, empty }: { rows: Row[]; values: Values; set: (name: string, value: string) => void; empty: string }) {
  const all = picked(values);
  const cell = "w-full min-w-20 rounded-lg border border-edge bg-panel px-2 py-1.5 text-right max-sm:text-base";
  if (rows.length === 0) return <p className="rounded-lg bg-page px-4 py-6 text-center text-soft">{empty}</p>;
  return (
    <div>
      <div className="cards max-h-[45vh] overflow-auto rounded-lg border border-line">
        <table className="w-full [&_td]:border-t [&_td]:border-line [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2">
          <thead className="sticky top-0 bg-page text-left text-xs text-soft">
            <tr><th className="font-medium">Lot</th><th className="font-medium">Place</th><th className="num font-medium">There now</th><th className="num font-medium">Age</th><th className="num font-medium">Cost</th><th className="num font-medium">Kg to take</th><th className="num font-medium">Bags</th></tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.location_id}>
                <td>
                  <span className="font-medium">{s.lot_no}</span> <span className="text-xs text-soft">{s.item_name}</span>
                  {(s.non_moving_flag || s.tags || (s.lab_qc && s.lab_qc !== "ok")) && <span className="flex gap-1">{s.lab_qc && s.lab_qc !== "ok" && <Badge tone="bad">Final QC not passed</Badge>}{s.non_moving_flag && <Badge tone="warn">Non-moving</Badge>}{s.tags && <Badge>{s.tags}</Badge>}</span>}
                </td>
                <td data-label="Place" className="whitespace-nowrap">{spot(s)}</td>
                <td data-label="There now" className="num">{kg(s.qty_kg)}<span className="block text-xs text-soft">{s.bag_count} bags</span></td>
                <td data-label="Age" className="num">{days(s.age_days)}</td>
                <td data-label="Cost" className="num">{rupees(s.cost_per_kg)}</td>
                <td data-label="Kg to take"><input aria-label={`Kg from lot ${s.lot_no} at ${spot(s)}`} inputMode="decimal" autoComplete="off" className={cell} value={values[`kg:${s.location_id}`] ?? ""} onChange={(e) => set(`kg:${s.location_id}`, e.target.value)} /></td>
                <td data-label="Bags"><input aria-label={`Bags from lot ${s.lot_no} at ${spot(s)}`} inputMode="numeric" autoComplete="off" placeholder="auto" className={cell} value={values[`bags:${s.location_id}`] ?? ""} onChange={(e) => set(`bags:${s.location_id}`, e.target.value)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-right">Taking <b className="tabular-nums">{kg(addKg(all.map((l) => l.kg)))} kg</b> from {all.length} {all.length === 1 ? "place" : "places"}</p>
    </div>
  );
}

/**
 * What is really free of an item: the kg in the godowns, less what is held for work orders. Shown in the pop-ups
 * that reserve or issue material, so the figure to go by is on screen before anything is entered.
 * `own` is what is held for the lot being worked on, which it may still use; `take` is what is being entered.
 */
export function FreeStock({ row, own = "0", take = "" }: { row?: Row; own?: string; take?: string }) {
  if (!row) return <p className="rounded-lg bg-page px-4 py-3 text-soft">Choose the material to see what is free.</p>;
  const left = (a: string, b: string) => (Number(a) - Number(b)).toFixed(3);
  const others = left(row.reserved_kg, own);
  const free = left(row.total_kg, row.reserved_kg);
  const after = take.trim() && !Number.isNaN(Number(take)) ? left(free, take) : null;
  const cell = "rounded-lg bg-page px-3 py-2";
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Stock of this material">
      <div className={cell}><dt className="text-xs text-soft">In the godowns</dt><dd className="font-semibold tabular-nums">{kg(row.total_kg)} kg</dd></div>
      <div className={cell}><dt className="text-xs text-soft">Held for work orders</dt><dd className="font-semibold tabular-nums">− {kg(row.reserved_kg)} kg</dd>{!isZero(own) && <dd className="text-xs text-soft">{kg(own)} for this lot, {kg(others)} for others</dd>}</div>
      <div className={`${cell} ${Number(free) < 0 ? "bg-bad-soft text-bad" : "bg-brand-soft text-brand-deep"}`}><dt className="text-xs">Free to use</dt><dd className="font-semibold tabular-nums">{kg(free)} kg</dd></div>
      {after !== null && <div className={`${cell} ${Number(after) < 0 ? "bg-bad-soft text-bad" : ""}`}><dt className="text-xs text-soft">Free after this</dt><dd className="font-semibold tabular-nums">{kg(after)} kg</dd></div>}
    </dl>
  );
}

/** "+" for found, plain "-" for lost. */
export const signed = (v: string) => `${v.startsWith("-") || isZero(v) ? "" : "+"}${kg(v)}`;
