"use client";
// The work order sheet, column for column as Ray Colors kept it in Excel. Every figure comes from
// real entries: issues, returns and what was recorded as coming out of production.
import { Link2, Plus } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { addKg, day, isNegative, isZero, keeps, kg, rupees, sumKg, time, wholeRupees, type Row } from "../../shared/lib";
import { useStart, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, More, Panel, Table, useFind, type Choice, type Field } from "../../shared/ui";
import { bayOptions, FreeStock, packing, picked, PickTable, reason } from "../store/common";

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

/** Where things stand, in the words the floor uses. */
export function standing(w: Row): { label: string; tone: "plain" | "good" | "warn" | "bad" } {
  if (w.status === "cancelled") return { label: "Cancelled", tone: "plain" };
  if (w.status === "closed") return { label: "Closed", tone: "plain" };
  if (!isNegative(w.final_pending_kg) && !isZero(w.final_pending_kg)) {
    if (w.target_date && w.target_date < today()) return { label: "Late", tone: "bad" };
    if (isZero(w.issued_kg) && isZero(w.completed_kg)) return { label: "Not started", tone: "plain" };
    return { label: "In production", tone: "warn" };
  }
  return { label: "Ready to close", tone: "good" };
}

const OUT_POOLS = [
  { value: "FG", label: "FG (produced)" }, { value: "WASHING", label: "Washing given" }, { value: "SCRAP", label: "Scrap added" },
  { value: "REUSABLE", label: "Reusable given" }, { value: "CHIPS", label: "Chips" }, { value: "OFF_BATCH", label: "Off Batch" },
];
export const poolName = (p: string) => ({ FG: "FG", WASHING: "Washing", SCRAP: "Scrap", REUSABLE: "Reusable", CHIPS: "Chips", OFF_BATCH: "Off Batch", RM: "RM", REJECTION: "Rejection" })[p] ?? p;
const dash = (v: string) => (isZero(v) ? "–" : kg(v));
const signedKg = (v: string) => (isZero(v) ? "0" : `${isNegative(v) ? "" : "+"}${kg(v)}`);
const note = (v: string | null) => (v ? <span title={v} className="line-clamp-2 min-w-36 max-w-56">{v}</span> : <span className="text-soft">–</span>);

type Filter = "open" | "done" | "all";

export function Register({ data, open }: ScreenProps) {
  const { me } = useMe();
  const [filter, setFilter] = useState<Filter>("open");
  const shown = data.register!.filter((w) => filter === "all" || (filter === "open") === (w.status === "open"));
  const [rows, find] = useFind(shown, ["lot_no", "wo_no", "product_code", "product_name", "remarks", "production_note", "packing_note"], "Find lot, product or note");
  const outPools = OUT_POOLS.filter((p) => keeps(me, p.value));

  const usable = data.stock!.filter((s) => s.pool !== "QUARANTINE" && s.pool !== "SCRAP");
  const order = (key: string) => data.pools!.findIndex((p) => p.code === key.split("|")[1]);
  const materials = [...new Map(usable.map((s) => [`${s.item_id}|${s.pool}`, `${s.item_name} (${data.pools!.find((p) => p.code === s.pool)?.name})`])).entries()]
    .sort((a, b) => order(a[0]) - order(b[0]) || a[1].localeCompare(b[1]));
  const fgItems = data.items!.filter((i) => i.item_type === "FG" && i.is_active !== false).map((i) => ({ value: i.id, label: `${i.item_code} · ${i.item_name}` }));

  const detailFields = (w?: Row): Field[] => [
    { name: "plannedKg", label: "Quantity required (kg)", type: "kg", initial: w?.planned_kg },
    { name: "reworkKg", label: "Rework quantity from finished goods (kg)", type: "kg", optional: true, initial: w && !isZero(w.rework_kg) ? w.rework_kg : "" },
    { name: "targetDate", label: "Required by date", type: "date", optional: true, initial: w?.target_date ?? "" },
    { name: "productionNote", label: "Special production instruction", type: "note", optional: true, initial: w?.production_note ?? "" },
    { name: "packingNote", label: "Special packing instruction", type: "note", optional: true, initial: w?.packing_note ?? "" },
    { name: "remarks", label: "Any special remarks", type: "note", optional: true, initial: w?.remarks ?? "" },
  ];
  const create = () =>
    open({
      title: "New work order", about: "It gets the next lot number. Everything made under it carries that number.", action: "production/create-work-order",
      button: "Create", done: "Work order created", wide: true,
      fields: [{ name: "productId", label: "Product code", type: "select", options: fgItems }, ...detailFields()],
      body: (v) => v,
    });
  const change = (w: Row) =>
    open({
      title: `Change lot ${w.lot_no}`, about: "Every change is kept with its reason, and shows on the job card.", action: "production/update-work-order",
      button: "Save changes", done: `Lot ${w.lot_no} changed`, wide: true,
      fields: [...detailFields(w), { ...reason, label: "Reason for the change" }],
      body: (v) => ({ ...v, workOrderId: w.id }),
    });
  const adjust = (w: Row) =>
    open({
      title: `Adjust lot ${w.lot_no}`,
      about: <>Pending production is <b className="text-ink">{kg(w.pending_kg)} kg</b>. An adjustment settles part of it without producing it: enter 15 if 15 kg short is accepted, or a minus figure if more is wanted. Final pending = pending − adjustment.</>,
      action: "production/adjust-work-order", button: "Save adjustment", done: `Lot ${w.lot_no} adjusted`,
      fields: [
        { name: "kg", label: "Quantity adjustment to complete (kg)", initial: isZero(w.adjustment_kg) ? w.pending_kg : w.adjustment_kg, hint: "0 removes the adjustment." },
        { ...reason, initial: w.adjustment_reason ?? "" },
      ],
      body: (v) => ({ ...v, workOrderId: w.id }),
    });
  const issue = (w: Row) => {
    const held = data.reservations!.filter((r) => r.work_order_id === w.id);
    open({
      title: `Issue to lot ${w.lot_no}`, wide: true, action: "store/issue-materials", button: "Issue", done: `Issued to lot ${w.lot_no}`,
      about: <>{w.product_name}, {kg(w.planned_kg)} kg required. Issued so far: <b className="text-ink">{kg(w.issued_kg)} kg</b>.{held.length > 0 && <> Still reserved for it: {held.map((r) => `${kg(r.open_kg)} kg ${r.item_name}`).join(", ")}.</>}</>,
      fields: [{ name: "material", label: "Material", type: "select", options: materials.map(([value, label]) => ({ value, label })), initial: held[0] && `${held[0].item_id}|${held[0].pool}`, hint: "RM, finished goods for rework, washing, rejection and the rest. You can change this and keep what you have already entered." }, { ...reason, initial: "Issue to production" }],
      extra: (v, set) => {
        const [item, pool] = (v.material ?? "").split("|");
        const row = data["item-stock"]!.find((r) => String(r.item_id) === item && r.pool === pool);
        const own = addKg(held.filter((r) => String(r.item_id) === item && r.pool === pool).map((r) => r.open_kg));
        const take = addKg(picked(v).map((l) => l.kg));
        return <>
          <FreeStock row={row} own={own} take={take} />
          <PickTable rows={usable.filter((s) => `${s.item_id}|${s.pool}` === v.material || v[`kg:${s.location_id}`])} values={v} set={set} empty="None in stock." />
        </>;
      },
      body: (v) => ({ workOrderId: w.id, reason: v.reason, lines: picked(v) }),
    });
  };
  const output = (w: Row) =>
    open({
      title: `Production and material back for lot ${w.lot_no}`, wide: true, action: "production/record-output", button: "Save", done: `Saved for lot ${w.lot_no}`,
      about: <>{w.product_name}. Completed till date <b className="text-ink">{kg(w.completed_kg)} kg</b> of {kg(w.planned_kg)}. Each line goes into stock under lot {w.lot_no}. You can enter only for the pools you keep.</>,
      fields: [{ name: "note", label: "Note", optional: true, hint: "For example the shift or the batch." }],
      lines: {
        name: "Line",
        fields: [
          { name: "pool", label: "What", type: "select", options: outPools },
          { name: "kg", label: "Kg", type: "kg" },
          ...packing,
          { name: "sub_location_id", label: "Put in", type: "select", options: bayOptions(data.places!) },
        ],
      },
      body: (v, lines) => ({ workOrderId: w.id, note: v.note, lines }),
    });
  const reserve = (w: Row) =>
    open({
      title: `Reserve material for lot ${w.lot_no}`, about: "A reservation is a claim. It does not move any stock.", action: "store/reserve", button: "Reserve", done: "Reserved",
      fields: [
        { name: "itemId", label: "Raw material", type: "select", options: data.items!.filter((i) => i.item_type === "RM").map((i) => ({ value: i.id, label: i.item_name })) },
        { name: "kg", label: "Kg", type: "kg" },
      ],
      extra: (v) => <FreeStock row={data["item-stock"]!.find((r) => String(r.item_id) === v.itemId && r.pool === "RM")} take={v.kg} />,
      body: (v) => ({ ...v, workOrderId: w.id }),
    });
  const end = (w: Row, status: "closed" | "cancelled") =>
    open({
      title: `${status === "closed" ? "Close" : "Cancel"} lot ${w.lot_no}`,
      about: <>Whatever is still reserved for it will be released, and nothing more can be issued or recorded. {status === "closed" && !isZero(w.final_pending_kg) && <b className="text-ink">Final pending is still {kg(w.final_pending_kg)} kg.</b>}</>,
      action: "store/end-work-order", button: status === "closed" ? "Close work order" : "Cancel work order", danger: status === "cancelled", done: `Lot ${w.lot_no} ${status}`, fields: [reason],
      body: (v) => ({ ...v, workOrderId: w.id, status }),
    });

  useStart({ order: me.is_head && create });
  const actions = (w: Row): Choice[] => {
    if (w.status !== "open" || (!me.is_head && me.pools_handled.length === 0)) return [];
    const list: Choice[] = [{ label: "Issue material", onClick: () => issue(w) }];
    if (outPools.length) list.push({ label: "Production and material back", onClick: () => output(w) });
    list.push({ label: "Reserve material", onClick: () => reserve(w) });
    if (me.is_head) list.push(
      { label: "Adjust quantity to complete", onClick: () => adjust(w) }, { label: "Change details", onClick: () => change(w) },
      { label: "Close", onClick: () => end(w, "closed") }, { label: "Cancel", onClick: () => end(w, "cancelled") },
    );
    return list;
  };

  const total = (key: string) => sumKg(rows.map((r) => r[key]));
  const tabs: { key: Filter; label: string; n: number }[] = [
    { key: "open", label: "Open", n: data.register!.filter((w) => w.status === "open").length },
    { key: "done", label: "Closed", n: data.register!.filter((w) => w.status !== "open").length },
    { key: "all", label: "All", n: data.register!.length },
  ];

  return (
    <>
      <Panel
        note={<>One row per lot, as on the Excel sheet. Choose a lot number to open its job card.</>}
        action={<>
          <div role="radiogroup" aria-label="Show" className="flex rounded-lg border border-line bg-page p-0.5 max-sm:w-full">
            {tabs.map((t) => (
              <button key={t.key} type="button" role="radio" aria-checked={filter === t.key} onClick={() => setFilter(t.key)}
                className={`rounded-md px-3 py-1.5 font-medium max-sm:flex-1 ${filter === t.key ? "bg-panel text-brand-deep shadow-sm" : "text-soft hover:text-ink"}`}>
                {t.label} <span className="text-soft tabular-nums">{t.n}</span>
              </button>
            ))}
          </div>
          {find}
          {me.is_head && <Button tone="main" onClick={create}><Plus size={16} aria-hidden />New work order</Button>}
        </>}
      >
        <Sheet rows={rows} total={total} actions={actions} empty={data.register!.length ? "Nothing matches." : "No work orders yet."} />
      </Panel>
      <Back data={data} />
      <Issued data={data} open={open} />
    </>
  );
}

// ------------------------------------------------------------------ the sheet

/** Where the Lab stands with a lot. Only products with QC parameters have an answer. */
const LAB_QC: Record<string, { label: string; tone: "plain" | "good" | "warn" | "bad" }> = {
  none: { label: "Not asked", tone: "warn" }, testing: { label: "In the Lab", tone: "plain" }, ok: { label: "Passed", tone: "good" }, failed: { label: "Failed", tone: "bad" },
};
type Col = { key: string; label: string; n?: boolean; cell: (w: Row) => ReactNode; foot?: (total: (k: string) => string) => ReactNode };
const groups: { name: string; cols: Col[] }[] = [
  {
    name: "Order",
    cols: [
      { key: "timestamp", label: "Timestamp", cell: (w) => <span className="whitespace-nowrap">{time(w.created_at)}<span className="block text-xs text-soft">{w.created_by_name}</span></span> },
      { key: "code", label: "Product code", cell: (w) => <span className="whitespace-nowrap font-medium">{w.product_code}<span className="block max-w-44 truncate text-xs font-normal text-soft" title={w.product_name}>{w.product_name}</span></span> },
      { key: "planned_kg", label: "Quantity required", n: true, cell: (w) => kg(w.planned_kg), foot: (t) => kg(t("planned_kg")) },
      { key: "rework_kg", label: "Rework qty from finished goods", n: true, cell: (w) => dash(w.rework_kg), foot: (t) => dash(t("rework_kg")) },
      { key: "production_note", label: "Special production instruction", cell: (w) => note(w.production_note) },
      { key: "packing_note", label: "Special packing instruction", cell: (w) => note(w.packing_note) },
      { key: "target_date", label: "Required by date", cell: (w) => <span className="whitespace-nowrap">{day(w.target_date)}</span> },
      { key: "remarks", label: "Any special remarks", cell: (w) => note(w.remarks) },
    ],
  },
  {
    name: "Production",
    cols: [
      { key: "completed_kg", label: "Completed till date", n: true, cell: (w) => <b>{dash(w.completed_kg)}</b>, foot: (t) => kg(t("completed_kg")) },
      { key: "pending_kg", label: "Pending production", n: true, cell: (w) => kg(w.pending_kg), foot: (t) => kg(t("pending_kg")) },
      { key: "adjustment_kg", label: "Qty adjustment to complete", n: true, cell: (w) => (isZero(w.adjustment_kg) ? "–" : <span title={w.adjustment_reason}>{signedKg(w.adjustment_kg)}</span>), foot: (t) => dash(t("adjustment_kg")) },
      { key: "final_pending_kg", label: "Final pending", n: true, cell: (w) => <b>{kg(w.final_pending_kg)}</b>, foot: (t) => kg(t("final_pending_kg")) },
      { key: "card", label: "Job card", cell: (w) => <Link href={`/production/card/${w.id}`} className="inline-grid place-items-center rounded-md p-1 text-brand hover:bg-brand-soft" aria-label={`Job card for lot ${w.lot_no}`}><Link2 size={16} aria-hidden /></Link> },
      { key: "status", label: "Status", cell: (w) => { const s = standing(w); return <Badge tone={s.tone}>{s.label}</Badge>; } },
      { key: "lab_qc", label: "Final QC", cell: (w) => { const q = LAB_QC[w.lab_qc as string]; return q ? <Link href={`/lab/requests?record=${w.lot_no}`}><Badge tone={q.tone}>{q.label}</Badge></Link> : "–"; } },
    ],
  },
  {
    name: "Material issued",
    cols: [
      { key: "rm_issued_kg", label: "Total RM issued", n: true, cell: (w) => dash(w.rm_issued_kg), foot: (t) => dash(t("rm_issued_kg")) },
      { key: "fg_issued_kg", label: "Total FG issued", n: true, cell: (w) => dash(w.fg_issued_kg), foot: (t) => dash(t("fg_issued_kg")) },
      { key: "washing_issued_kg", label: "Total washing issued", n: true, cell: (w) => dash(w.washing_issued_kg), foot: (t) => dash(t("washing_issued_kg")) },
      { key: "rejection_used_kg", label: "Total rejected used", n: true, cell: (w) => dash(w.rejection_used_kg), foot: (t) => dash(t("rejection_used_kg")) },
      { key: "issued_kg", label: "Total", n: true, cell: (w) => <b title={isZero(w.other_issued_kg) ? undefined : `Includes ${kg(w.other_issued_kg)} kg of chips, reusable or off batch`}>{dash(w.issued_kg)}{!isZero(w.other_issued_kg) && "*"}</b>, foot: (t) => kg(t("issued_kg")) },
    ],
  },
  {
    name: "Material given back",
    cols: [
      { key: "washing_given_kg", label: "Washing given", n: true, cell: (w) => dash(w.washing_given_kg), foot: (t) => dash(t("washing_given_kg")) },
      { key: "scrap_added_kg", label: "Scrap added", n: true, cell: (w) => dash(w.scrap_added_kg), foot: (t) => dash(t("scrap_added_kg")) },
      { key: "reusable_given_kg", label: "Reusable given", n: true, cell: (w) => dash(w.reusable_given_kg), foot: (t) => dash(t("reusable_given_kg")) },
      { key: "given_kg", label: "Total", n: true, cell: (w) => <b title={isZero(w.other_given_kg) ? undefined : `Includes ${kg(w.other_given_kg)} kg of chips or off batch`}>{dash(w.given_kg)}{!isZero(w.other_given_kg) && "*"}</b>, foot: (t) => kg(t("given_kg")) },
    ],
  },
  {
    name: "Difference",
    cols: [
      { key: "difference_kg", label: "Material issued vs submitted back", n: true, cell: (w) => (isZero(w.issued_kg) ? "–" : <b>{kg(w.difference_kg)}</b>), foot: (t) => kg(t("difference_kg")) },
      { key: "difference_pct", label: "%", n: true, cell: (w) => (w.difference_pct == null ? "–" : `${w.difference_pct}%`) },
      { key: "difference_value", label: "Amount", n: true, cell: (w) => (w.difference_value == null ? "–" : rupees(w.difference_value)), foot: () => null },
    ],
  },
];

function Sheet({ rows, total, actions, empty }: { rows: Row[]; total: (k: string) => string; actions: (w: Row) => Choice[]; empty: string }) {
  if (rows.length === 0) return <p className="px-4 py-10 text-center text-soft">{empty}</p>;
  const cols = groups.flatMap((g) => g.cols);
  const amount = rows.reduce((s, r) => s + Number(r.difference_value ?? 0), 0);
  const sticky = "sticky left-0 z-[1] border-r border-line";
  return (
    <div className="max-h-[calc(100dvh-13rem)] overflow-auto [scrollbar-width:thin]">
      <table className="w-full border-separate border-spacing-0 text-sm [&_td]:border-b [&_td]:border-line [&_td]:px-3 [&_td]:py-2 [&_td]:align-top">
        <thead className="sticky top-0 z-[2] text-left text-xs">
          <tr className="text-white">
            <th rowSpan={2} className={`${sticky} bg-brand-deep px-3 py-2 align-bottom font-semibold`}>Lot number</th>
            {groups.map((g, i) => <th key={g.name} colSpan={g.cols.length} className={`px-3 py-1.5 font-semibold ${i % 2 ? "bg-brand" : "bg-brand-deep"} border-l border-white/20`}>{g.name}</th>)}
            <th rowSpan={2} className="bg-brand-deep px-3 py-2"><span className="sr-only">Actions</span></th>
          </tr>
          <tr className="bg-brand text-white/95">
            {groups.flatMap((g, gi) => g.cols.map((c, ci) => (
              <th key={c.key} className={`px-3 py-2 align-bottom font-medium leading-tight ${c.n ? "text-right" : ""} ${ci === 0 ? "border-l border-white/20" : ""} ${gi % 2 ? "bg-[#5a3d98]" : "bg-brand"} ${c.n ? "min-w-24" : ""}`}>{c.label}</th>
            )))}
          </tr>
        </thead>
        <tbody>
          {rows.map((w) => (
            <tr key={w.id} className="group">
              <td className={`${sticky} bg-panel group-hover:bg-[#faf8fd]`}>
                <Link href={`/production/card/${w.id}`} className="font-semibold text-brand-deep underline-offset-2 hover:underline">{w.lot_no}</Link>
                <span className="block text-xs whitespace-nowrap text-soft">{w.wo_no}</span>
              </td>
              {cols.map((c) => <td key={c.key} className={`group-hover:bg-[#faf8fd] ${c.n ? "num" : ""}`}>{c.cell(w)}</td>)}
              <td className="group-hover:bg-[#faf8fd]"><More of={`lot ${w.lot_no}`} items={actions(w)} /></td>
            </tr>
          ))}
        </tbody>
        <tfoot className="sticky bottom-0 z-[2] bg-page font-semibold [&_td]:border-t [&_td]:border-edge">
          <tr>
            <td className={`${sticky} bg-page`}>Total<span className="block text-xs font-normal text-soft">{rows.length} {rows.length === 1 ? "lot" : "lots"}</span></td>
            {cols.map((c) => <td key={c.key} className={c.n ? "num" : ""}>{c.key === "difference_value" ? wholeRupees(String(amount)) : c.foot?.(total)}</td>)}
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

// ------------------------------------------------------- what came back, what went in

function Back({ data }: { data: ScreenProps["data"] }) {
  const [rows, find] = useFind(data.outputs!, ["lot_no", "wo_no", "pool", "recorded_by", "reason"], "Find lot, pool or person");
  return (
    <Panel title="Production and material given back" note="The last 500 entries. A wrong one is reversed on the Movements screen of Store, while its work order is open." action={find}>
      <Table head={["Lot", "What", "When", "Put in", "Note", { n: "Kg" }]} empty={data.outputs!.length ? "Nothing matches." : "Nothing recorded yet."}>
        {rows.map((o) => (
          <tr key={o.movement_id}>
            <td className="font-medium whitespace-nowrap">{o.lot_no}<span className="block text-xs font-normal text-soft">{o.wo_no}</span></td>
            <td><Badge tone={o.pool === "FG" ? "good" : "plain"}>{o.pool === "FG" ? "Produced" : `${poolName(o.pool)} given`}</Badge></td>
            <td className="whitespace-nowrap">{time(o.moved_at)}<span className="block text-xs text-soft">{o.recorded_by}</span></td>
            <td className="whitespace-nowrap">{o.godown_name} / {o.bay}</td>
            <td>{o.reason}</td>
            <td className="num font-semibold">{kg(o.qty_kg)}</td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}

function Issued({ data, open }: Pick<ScreenProps, "data" | "open">) {
  const { me } = useMe();
  const [issues, find] = useFind(data.issues!, ["wo_no", "item_name", "lot_no", "issued_by"], "Find order, item or lot");
  const lotOf = new Map(data.register!.map((w) => [w.id, w.lot_no]));
  const giveBack = (x: Row) =>
    open({
      title: `Return from lot ${lotOf.get(x.work_order_id) ?? x.wo_no}`, about: <>{x.item_name}, lot {x.lot_no}. <b className="text-ink">{kg(x.net_kg)} kg</b> of this issue is still out. It goes back into the same lot.</>,
      action: "store/return-material", button: "Return", done: `Returned to lot ${x.lot_no}`,
      fields: [{ name: "kg", label: "Kg coming back", type: "kg" }, ...packing, { name: "subLocationId", label: "Put in", type: "select", options: bayOptions(data.places!) }, reason],
      body: (v) => ({ ...v, issueId: x.issue_id }),
    });
  return (
    <Panel title="Issued material" note="The last 200 issues. RM that was not processed can come back while the work order is open." action={find}>
      <Table head={["For lot", "Material", "When", { n: "Issued" }, { n: "Returned" }, { n: "Used" }, ""]} empty={data.issues!.length ? "Nothing matches." : "Nothing issued yet."}>
        {issues.map((x) => (
          <tr key={x.issue_id}>
            <td className="font-medium whitespace-nowrap">{lotOf.get(x.work_order_id) ?? "–"}<span className="block text-xs font-normal text-soft">{x.wo_no}</span></td>
            <td>{x.item_name} <span className="text-xs text-soft">{poolName(x.pool)}</span><Link href={`/store/trace?record=${encodeURIComponent(x.lot_no)}`} className="block text-xs text-soft underline underline-offset-2 hover:text-ink">Lot {x.lot_no}</Link></td>
            <td className="whitespace-nowrap">{time(x.issued_at)}<span className="block text-xs text-soft">{x.issued_by}</span></td>
            <td className="num">{kg(x.issued_kg)}</td>
            <td className="num">{isZero(x.returned_kg) ? "–" : kg(x.returned_kg)}</td>
            <td className="num font-semibold">{kg(x.net_kg)}</td>
            <td className="text-right">{x.status === "open" && x.pool === "RM" && keeps(me, "RM") && !isZero(x.net_kg) && <Button small onClick={() => giveBack(x)}>Return</Button>}</td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}
