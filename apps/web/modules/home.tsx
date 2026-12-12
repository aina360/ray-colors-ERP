"use client";
// The first page after signing in: what waits for you, and the state of the stock.
import { ArrowRight, CircleCheck } from "lucide-react";
import Link from "next/link";
import { addKg, isZero, keeps, kg, time, wholeRupees, type Person, type Row } from "../shared/lib";
import { LoadState, PageHead, useLists, type Data } from "../shared/module-page";
import { useMe } from "../shared/shell";
import { Panel } from "../shared/ui";
import { standing } from "./production/register";
import { modules } from "./registry";
import { signed } from "./store/common";

type Task = { title: string; about: string; href: string; bad?: boolean };
const s = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const lists = ["alerts", "valuation", "ageing", "transfers", "corrections", "qc-waiting", "audit-rounds", "audit-items", "opening-status", "opening-lines", "movements"].map((l) => `store/${l}`).concat("production/register");

function tasksFor(me: Person, data: Data): Task[] {
  const tasks: Task[] = [];
  const wrong = data.alerts!.filter((a) => a.kind === "balance_wrong").length;
  if (wrong) tasks.push({ title: "Stock does not agree with its movements", about: `${s(wrong, "place")}. Stop entering stock and call support.`, href: "/store/reports", bad: true });

  const low = data.alerts!.filter((a) => a.kind === "reorder");
  if (low.length && (me.is_head || keeps(me, "RM") || keeps(me, "FG"))) {
    tasks.push({ title: `${s(low.length, "item")} below minimum level`, about: low.slice(0, 3).map((a) => a.message.split(":")[0]).join(", ") + (low.length > 3 ? " and more" : ""), href: "/store/reports" });
  }

  for (const c of data.corrections!) {
    const may = c.raised_by_id !== me.id && (c.status === "pending" ? me.is_head : c.status === "head_approved" && me.is_management);
    if (may) tasks.push({ title: `Approve or reject ${c.correction_no}`, about: `${c.item_name}, ${signed(c.difference_kg)} kg. ${c.raised_by}: “${c.finding}”`, href: "/store/corrections" });
  }
  if (me.can_release_qc) for (const q of data["qc-waiting"]!) tasks.push({ title: `Decide on ${q.item_name}`, about: `${kg(q.qty_kg)} kg of lot ${q.lot_no} in Quarantine${q.held_note ? `. On hold: ${q.held_note}` : ""}`, href: "/store/quality" });
  for (const t of data.transfers!.filter((x) => x.status === "in_transit" && keeps(me, x.pool))) {
    tasks.push({ title: `Receive ${t.challan_no} at ${t.to_godown}`, about: `${kg(t.sent_kg)} kg ${t.item_name}, sent ${time(t.sent_at)}`, href: "/store/transfers" });
  }
  for (const r of data["audit-rounds"]!.filter((x) => x.status === "open")) {
    const unexplained = data["audit-items"]!.filter((i) => i.round_id === r.id && i.counted_kg !== null && !i.is_resolved).length;
    if (r.assigned_head_id === me.id && r.counted < r.items) tasks.push({ title: `Count ${s(r.items - r.counted, "item")} for ${r.round_no}`, about: "You were chosen to count this round.", href: "/store/audits" });
    else if (r.assigned_head_id === me.id && unexplained) tasks.push({ title: `Explain ${s(unexplained, "gap")} in ${r.round_no}`, about: "The count and the book differ by more than is allowed.", href: "/store/audits" });
    else if (me.is_management && r.resolved === r.items) tasks.push({ title: `Clear ${r.round_no}`, about: "Everything is counted and settled.", href: "/store/audits" });
  }
  const o = data["opening-status"]![0]!;
  if (me.is_management && o.status === "draft" && o.line_count > 0) tasks.push({ title: "Check the opening balance", about: `${s(o.line_count, "line")} in the draft, ${kg(o.total_kg)} kg. It is not in stock until approved.`, href: "/store/opening-balance" });
  return tasks;
}

export function Home() {
  const { me } = useMe();
  const { data, failed, load, ready } = useLists(lists);
  return (
    <>
      <PageHead title="Home" about={new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date())} />
      <LoadState ready={ready} failed={failed} retry={load} />
      {ready && <Overview me={me} data={data} />}
    </>
  );
}

function Overview({ me, data }: { me: Person; data: Data }) {
  const tasks = tasksFor(me, data);
  const total = data.valuation![0];
  const moving = addKg(data.valuation!.filter((v) => v.place === "In transit").map((v) => v.kg));
  const still = addKg(data.ageing!.map((a) => a.kg_non_moving));
  const figures = [
    { name: "All stock, in transit included", value: `${kg(total?.all_kg ?? "0")} kg`, href: "/store/stock" },
    { name: "Value at cost", value: wholeRupees(total?.all_value ?? "0"), href: "/store/reports" },
    { name: "In transit", value: `${kg(moving)} kg`, href: "/store/transfers" },
    { name: "Non-moving", value: `${kg(still)} kg`, href: "/store/reports" },
  ];
  return (
    <>
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line xl:grid-cols-4">
        {figures.map((f) => (
          <Link key={f.name} href={f.href} className="flex flex-col bg-panel px-4 py-4 hover:bg-brand-soft focus-visible:-outline-offset-2">
            <dt className="text-soft">{f.name}</dt>
            <dd className="mt-1 text-xl font-semibold tracking-tight sm:text-[1.75rem] sm:leading-9">{f.value}</dd>
          </Link>
        ))}
      </dl>
      <div className="grid grid-cols-[minmax(0,1fr)] items-stretch gap-4 md:grid-cols-2 xl:grid-cols-3">
        <ValueByType rows={data.valuation!} />
        <MovingShare rows={data.ageing!} />
        <WorkOrders rows={data.register!} />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 xl:grid-cols-2">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <Panel title={tasks.length ? `Waiting for you: ${tasks.length}` : "Waiting for you"}>
          {tasks.length === 0 ? (
            <p className="flex items-center gap-3 px-4 py-6 text-soft"><CircleCheck size={20} aria-hidden className="text-brand" />Nothing is waiting for you.</p>
          ) : (
            <ul className="divide-y divide-line">
              {tasks.map((t) => (
                <li key={t.title + t.about}>
                  <Link href={t.href} className="group flex items-center gap-3 px-4 py-3 hover:bg-page focus-visible:-outline-offset-2">
                    <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${t.bad ? "bg-bad" : "bg-sun"}`} />
                    <span className="min-w-0 flex-1"><span className={`block font-semibold ${t.bad ? "text-bad" : ""}`}>{t.title}</span><span className="line-clamp-2 text-soft">{t.about}</span></span>
                    <ArrowRight size={17} aria-hidden className="shrink-0 text-soft group-hover:text-ink" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Age rows={data.ageing!} />
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <PoolBars rows={data.valuation!} />
        <Panel title="Latest movements" action={<Link href="/store/movements" className="font-medium text-brand hover:underline">See all</Link>}>
          <ul className="divide-y divide-line">
            {data.movements!.slice(0, 7).map((m) => (
              <li key={m.id} className="flex items-baseline gap-4 px-4 py-2.5">
                <span className="min-w-0 flex-1"><span className="font-medium">{m.item_name}</span><span className="block truncate text-xs text-soft">{m.from_place} to {m.to_place} · {m.user_name}, {time(m.moved_at)}</span></span>
                <span className="num font-semibold">{kg(m.qty_kg)} kg</span>
              </li>
            ))}
          </ul>
        </Panel>
        </div>
      </div>
      <p className="text-soft">Still to come: {modules.filter((m) => !m.href).map((m) => m.name).join(", ")}. Each will work from this same stock.</p>
    </>
  );
}

// Bar lengths are drawings, so a rounded number is fine here. Every figure shown is exact.
const share = (v: string, of: number) => `${Math.max(0.6, (Number(v) / of) * 100)}%`;

function PoolBars({ rows }: { rows: Row[] }) {
  const pools = [...new Map(rows.map((r) => [r.pool as string, r.pool_name as string])).entries()].map(([code, name]) => {
    const places = rows.filter((r) => r.pool === code);
    return { code, name, places, kg: addKg(places.map((p) => p.kg)) };
  });
  const most = Math.max(1, ...pools.map((p) => Number(p.kg)));
  return (
    <Panel title="Stock by pool" note="Kg, in transit included. Choose a pool to open it.">
      <ul className="py-2">
        {pools.map((p) => (
          <li key={p.code} className="group relative">
            <Link href={`/store/stock?record=${p.code}`} aria-describedby={`pool-${p.code}`} className="grid grid-cols-[6rem_minmax(0,1fr)_auto] items-center gap-3 px-4 py-1.5 hover:bg-page focus-visible:-outline-offset-2">
              <span className="truncate font-medium">{p.name}</span>
              <span aria-hidden className="h-4"><span className="block h-full rounded-r bg-chart group-hover:bg-brand-deep" style={{ width: share(p.kg, most) }} /></span>
              <span className="num min-w-14">{kg(p.kg)}</span>
            </Link>
            <div id={`pool-${p.code}`} role="tooltip" className="pointer-events-none absolute top-full left-32 z-10 hidden min-w-56 rounded-lg border border-line bg-panel p-3 text-xs shadow-lg group-focus-within:block group-hover:block">
              <span className="font-semibold">{p.name}: {kg(p.kg)} kg</span>
              {p.places.map((x) => <span key={x.place} className="mt-1 flex justify-between gap-4"><span className="text-soft">{x.place}</span><span className="num">{kg(x.kg)} kg · {wholeRupees(x.value)}</span></span>)}
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

const ages = [
  { key: "kg_0_30", name: "Up to 30 days", color: "bg-age-1" }, { key: "kg_31_90", name: "31 to 90", color: "bg-age-2" },
  { key: "kg_91_240", name: "91 to 240", color: "bg-age-3" }, { key: "kg_over_240", name: "Over 240", color: "bg-age-4" },
];
function Age({ rows }: { rows: Row[] }) {
  const parts = ages.map((a) => ({ ...a, kg: addKg(rows.map((r) => r[a.key])) }));
  const all = Math.max(1, ...[Number(addKg(parts.map((p) => p.kg)))]);
  return (
    <Panel title="Age of stock" action={<Link href="/store/reports" className="font-medium text-brand hover:underline">By item</Link>}>
      <div className="px-4 py-4">
        <div aria-hidden className="flex h-7 gap-0.5 overflow-hidden rounded">
          {parts.filter((p) => !isZero(p.kg)).map((p) => <span key={p.key} title={`${p.name}: ${kg(p.kg)} kg`} className={p.color} style={{ width: share(p.kg, all) }} />)}
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
          {parts.map((p) => (
            <div key={p.key}>
              <dt className="flex items-center gap-1.5 text-xs text-soft"><span aria-hidden className={`size-2.5 rounded-sm ${p.color}`} />{p.name}</dt>
              <dd className="mt-0.5 text-base font-semibold tabular-nums">{kg(p.kg)} kg</dd>
            </div>
          ))}
        </dl>
      </div>
    </Panel>
  );
}

// The four kinds of stock in the client's own stock summary. Every pool belongs to one.
const kinds = [
  { name: "Raw material", pools: ["QUARANTINE", "RM", "CHIPS"], color: "#5a3aa8" },
  { name: "Finished goods", pools: ["FG"], color: "#c2417e" },
  { name: "Washing & reusable", pools: ["WASHING", "REUSABLE"], color: "#e09a2b" },
  { name: "Off batch, rejection & scrap", pools: ["OFF_BATCH", "REJECTION", "SCRAP"], color: "#12968f" },
];
const kindOf = (pool: string) => kinds.find((k) => k.pools.includes(pool)) ?? kinds[0]!;
const pct = (part: number, all: number) => (all > 0 ? `${((part / all) * 100).toFixed(1)}%` : "0%");

/** Stock value split by kind: a ring with a gap between parts, every part named with its value beside it. */
function ValueByType({ rows }: { rows: Row[] }) {
  const parts = kinds.map((k) => {
    const mine = rows.filter((r) => kindOf(r.pool as string) === k);
    return { ...k, value: mine.reduce((a, r) => a + Number(r.value), 0), kg: addKg(mine.map((r) => r.kg)) };
  });
  const all = parts.reduce((a, p) => a + p.value, 0);
  const r = 42, around = 2 * Math.PI * r, gap = all > 0 ? 1.5 : 0;
  let at = 0;
  return (
    <Panel title="Stock value by kind" note="At cost, in transit included." action={<Link href="/store/reports" className="font-medium text-brand hover:underline">Reports</Link>}>
      <div className="flex flex-wrap items-center gap-4 px-4 py-4">
        <svg viewBox="0 0 110 110" width={120} height={120} className="shrink-0" role="img" aria-label={parts.map((p) => `${p.name} ${pct(p.value, all)}`).join(", ")}>
          <circle cx="55" cy="55" r={r} fill="none" stroke="var(--color-line)" strokeWidth="14" />
          {parts.filter((p) => p.value > 0).map((p) => {
            const len = (p.value / all) * around;
            const el = (
              <circle key={p.name} cx="55" cy="55" r={r} fill="none" stroke={p.color} strokeWidth="14" transform="rotate(-90 55 55)"
                strokeDasharray={`${Math.max(0.5, len - gap)} ${around}`} strokeDashoffset={-at} className="transition-opacity hover:opacity-80">
                <title>{`${p.name}: ${wholeRupees(String(p.value))}, ${kg(p.kg)} kg (${pct(p.value, all)})`}</title>
              </circle>
            );
            at += len;
            return el;
          })}
          <text x="55" y="52" textAnchor="middle" className="fill-soft text-[8px]">Total</text>
          <text x="55" y="64" textAnchor="middle" className="fill-ink text-[10px] font-semibold">{shortRupees(all)}</text>
        </svg>
        <ul className="grid min-w-40 flex-1 gap-2.5">
          {parts.map((p) => (
            <li key={p.name} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-x-2">
              <span aria-hidden className="size-2.5 translate-y-0.5 rounded-sm" style={{ background: p.color }} />
              <span className="leading-snug">{p.name}</span>
              <span className="num font-semibold">{pct(p.value, all)}</span>
              <span />
              <span className="col-span-2 text-xs text-soft">{wholeRupees(String(p.value))} · {kg(p.kg)} kg</span>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}
function shortRupees(v: number) {
  if (v >= 1e7) return `₹${(v / 1e7).toFixed(2)} Cr`;
  if (v >= 1e5) return `₹${(v / 1e5).toFixed(2)} L`;
  return wholeRupees(String(v));
}

/** Moving against non-moving stock for each kind, as in the client's stock amount analysis. */
function MovingShare({ rows }: { rows: Row[] }) {
  const parts = kinds.map((k) => {
    const mine = rows.filter((r) => kindOf(r.pool as string) === k);
    const all = Number(addKg(mine.flatMap((r) => ages.map((a) => r[a.key]))));
    const still = Number(addKg(mine.map((r) => r.kg_non_moving)));
    return { name: k.name, all, still, moving: all - still };
  });
  return (
    <Panel title="Moving and non-moving" note="Kg of each kind, against stock not moved for a while." action={<Link href="/store/reports" className="font-medium text-brand hover:underline">By item</Link>}>
      <div className="px-4 py-4">
        <div className="mb-3 flex gap-4 text-xs text-soft">
          <span className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-sm bg-age-2" />Moving</span>
          <span className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-sm bg-age-4" />Non-moving</span>
        </div>
        <ul className="grid gap-3.5">
          {parts.map((p) => (
            <li key={p.name}>
              <div className="flex items-baseline justify-between gap-3"><span className="truncate font-medium">{p.name}</span><span className="num text-xs text-soft">{kg(String(p.all))} kg</span></div>
              <div className="mt-1 flex h-3.5 gap-0.5 overflow-hidden rounded bg-line" title={`Moving ${kg(String(p.moving))} kg, non-moving ${kg(String(p.still))} kg`}>
                {p.moving > 0 && <span className="bg-age-2" style={{ width: pct(p.moving, p.all) }} />}
                {p.still > 0 && <span className="bg-age-4" style={{ width: pct(p.still, p.all) }} />}
              </div>
              <p className="mt-0.5 text-xs text-soft">{p.all > 0 ? `${pct(p.still, p.all)} non-moving (${kg(String(p.still))} kg)` : "No stock"}</p>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}

/** Open work orders by where they stand, as in the client's pending work order status. */
function WorkOrders({ rows }: { rows: Row[] }) {
  const order = ["Late", "Not started", "In production", "Ready to close"];
  const open = rows.filter((w) => w.status === "open");
  const parts = order.map((name) => {
    const mine = open.filter((w) => standing(w).label === name);
    return { name, n: mine.length, kg: Number(addKg(mine.map((w) => w.planned_kg ?? "0"))) };
  });
  const most = Math.max(1, ...parts.map((p) => p.kg));
  return (
    <Panel title={`Open work orders: ${open.length}`} note="Kg ordered, by where each lot stands." action={<Link href="/production" className="font-medium text-brand hover:underline">Work orders</Link>}>
      <ul className="grid gap-3 px-4 py-4">
        {parts.map((p) => (
          <li key={p.name}>
            <Link href="/production" className="group grid grid-cols-[7rem_minmax(0,1fr)_auto] items-center gap-3">
              <span className={`truncate font-medium ${p.name === "Late" && p.n ? "text-bad" : ""}`}>{p.name}</span>
              <span aria-hidden className="h-3.5"><span className={`block h-full rounded-r ${p.name === "Late" ? "bg-bad" : "bg-chart"} group-hover:opacity-80`} style={{ width: p.kg ? share(String(p.kg), most) : "0" }} /></span>
              <span className="num min-w-24 text-xs"><b className="text-sm">{kg(String(p.kg))}</b> kg · {p.n}</span>
            </Link>
          </li>
        ))}
      </ul>
      {open.length === 0 && <p className="px-4 pb-4 text-soft">No work order is open.</p>}
    </Panel>
  );
}
