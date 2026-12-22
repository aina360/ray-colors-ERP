"use client";
// The first page after signing in: what waits for you, and the state of the stock.
import { ArrowRight, Boxes, CircleCheck, IndianRupee, Timer, Truck } from "lucide-react";
import Link from "next/link";
import { addKg, isOneOf, isZero, keeps, kg, time, wholeRupees, type Person, type Row } from "../shared/lib";
import { AreaChart, Columns, colors, Donut, Key } from "../shared/charts";
import { LoadState, PageHead, useLists, type Data } from "../shared/module-page";
import { useMe } from "../shared/shell";
import { Panel } from "../shared/ui";
import { standing } from "./production/register";
import { guards, labDecides, labDesk, modules } from "./registry";
import { signed } from "./store/common";

type Task = { title: string; about: string; href: string; bad?: boolean };
const s = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const lists = ["alerts", "valuation", "ageing", "item-stock", "transfers", "corrections", "qc-waiting", "audit-rounds", "audit-items", "opening-status", "opening-lines", "movements"].map((l) => `store/${l}`).concat("production/register", "sales/dispatches", "sales/sales-alerts", "sales/orders", "lab/lab-requests", "lab/my-tests", "hr/pay-waiting");

function tasksFor(me: Person, data: Data): Task[] {
  const tasks: Task[] = [];
  const wrong = data.alerts!.filter((a) => a.kind === "balance_wrong").length;
  if (wrong) tasks.push({ title: "Stock does not agree with its movements", about: `${s(wrong, "place")}. Stop entering stock and call support.`, href: "/store/reports", bad: true });

  const low = data.alerts!.filter((a) => a.kind === "reorder");
  if (low.length && (me.is_head || keeps(me, "RM") || keeps(me, "FG"))) {
    tasks.push({ title: `${s(low.length, "item")} below minimum level`, about: low.slice(0, 3).map((a) => a.message.split(":")[0]).join(", ") + (low.length > 3 ? " and more" : ""), href: "/store/reports" });
  }

  // Job work or a returnable past the date it should have been back by.
  for (const a of data.alerts!.filter((x) => x.kind === "outward_overdue")) {
    if (me.is_head || me.pools_handled.length > 0) tasks.push({ title: `Chase ${a.ref}`, about: `${a.message}.`, href: "/store/out-and-back" });
  }

  // Sales: each dispatch waits on one person at a time.
  for (const d of data.dispatches!) {
    const what = `${kg(d.status === "planned" ? d.planned_kg : d.loaded_kg)} kg ${d.item_name} for ${d.party}`;
    if (d.status === "planned" && keeps(me, "FG") && d.planned_date <= new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10))
      tasks.push({ title: `Load ${d.dispatch_no} at ${d.unit}`, about: what, href: "/sales/dispatches" });
    if (d.status === "loaded" && isOneOf(me, "ACCOUNTS")) tasks.push({ title: `Invoice ${d.dispatch_no}`, about: `${what}, on ${d.vehicle_no}`, href: "/sales/dispatches" });
    if (d.status === "invoiced" && guards(me, d.has_guard)) tasks.push({ title: `Let out ${d.vehicle_no}`, about: `${what}, invoice ${d.invoice_no}`, href: "/sales/gate" });
  }
  const late = data["sales-alerts"]!.filter((a) => a.kind === "order_late");
  if (late.length && isOneOf(me, "SALES_HEAD", "SALES")) {
    tasks.push({ title: `${s(late.length, "order")} past the dispatch date`, about: late.slice(0, 2).map((a) => a.message).join(". "), href: "/sales/sales-orders" });
  }

  // The Lab: each request waits on one step at a time.
  const own = data["my-tests"]!.filter((t) => !t.done_at);
  if (own.length) tasks.push({ title: `${s(own.length, "lab test")} to do`, about: own.slice(0, 3).map((t) => `${t.test} of ${t.item_name}`).join(", "), href: "/lab/my-tests" });
  for (const r of data["lab-requests"]!) {
    const about = `${r.item_name}${r.lot_no ? `, lot ${r.lot_no}` : ""}. Asked by ${r.raised_by_name}`, href = `/lab/requests?record=${r.request_no}`;
    if (r.status === "received" && labDesk(me)) tasks.push({ title: `Allocate ${r.request_no}`, about, href });
    if (r.status === "review" && labDecides(me)) tasks.push({ title: `Give the final readings of ${r.request_no}`, about, href });
    if (r.status === "failed" && !r.retested_by && (isOneOf(me, "LAB_INCHARGE", "TECH_HEAD") || me.position_code === (r.kind === "purchase" ? "PURCHASE" : r.kind === "production" ? "PRODUCTION" : "")))
      tasks.push({ title: `${r.request_no} failed`, about, href, bad: true });
  }

  // Salaries: each one waits on one person at a time.
  const pay = data["pay-waiting"]![0]!;
  if (pay.returned) tasks.push({ title: `${s(pay.returned, "salary", "salaries")} returned to you`, about: "Management has asked for another look.", href: "/hr/salaries" });
  if (pay.to_approve) tasks.push({ title: `Approve ${s(pay.to_approve, "salary", "salaries")}`, about: "HR has submitted them.", href: "/hr/salaries" });
  if (pay.to_pay) tasks.push({ title: `Pay ${s(pay.to_pay, "salary", "salaries")}`, about: "Approved and not yet marked paid.", href: "/hr/salaries" });

  for (const c of data.corrections!) {
    const may = c.raised_by_id !== me.id && (c.status === "pending" ? me.is_head : c.status === "head_approved" && me.is_management);
    if (may) tasks.push({ title: `Approve or reject ${c.correction_no}`, about: `${c.item_name}, ${signed(c.difference_kg)} kg. ${c.raised_by}: “${c.finding}”`, href: "/store/corrections" });
  }
  // Not while the Lab is still testing it: that comes first.
  if (me.can_release_qc) for (const q of data["qc-waiting"]!.filter((x) => !x.lab_no || ["passed", "failed", "released"].includes(x.lab_status))) tasks.push({ title: `Decide on ${q.item_name}`, about: `${kg(q.qty_kg)} kg of lot ${q.lot_no} in Quarantine${q.held_note ? `. On hold: ${q.held_note}` : ""}`, href: "/store/quality" });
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
      <PageHead title="Home" trail={["Dashboard"]} />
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
  // Free stock is what is in the godowns less what work orders have claimed. Stock on the road is not in a godown yet.
  const reserved = addKg(data["item-stock"]!.map((r) => r.reserved_kg));
  const free = addKg(data["item-stock"]!.map((r) => r.free_kg));
  const sitting = data.transfers!.filter((t) => t.status === "in_transit").length;
  const allKg = Number(total?.all_kg ?? 0);
  const rawShare = (() => {
    const v = data.valuation!, all = v.reduce((n, r) => n + Number(r.value), 0);
    return all > 0 ? pct(v.filter((r) => kindOf(r.pool as string) === kinds[0]).reduce((n, r) => n + Number(r.value), 0), all) : "0%";
  })();
  const figures = [
    { name: "Free stock", value: `${kg(free)} kg`, about: `${kg(total?.all_kg ?? "0")} kg in all, less ${kg(reserved)} kg held for work orders${isZero(moving) ? "" : ` and ${kg(moving)} on the road`}`, href: "/store/stock", icon: Boxes },
    { name: "Value at cost", value: wholeRupees(total?.all_value ?? "0"), about: `${rawShare} is raw material`, href: "/store/reports", icon: IndianRupee },
    { name: "In transit", value: `${kg(moving)} kg`, about: sitting ? `${s(sitting, "transfer")} to receive` : "Nothing on the road", href: "/store/transfers", icon: Truck },
    { name: "Non-moving", value: `${kg(still)} kg`, about: `${pct(Number(still), allKg)} of all stock`, href: "/store/reports", icon: Timer },
  ];
  return (
    <>
      <Welcome me={me} waiting={tasks.length} />
      <dl className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        {figures.map((f) => (
          <Link key={f.name} href={f.href} className="group flex flex-col rounded-xl bg-panel p-4 shadow-[0_1px_4px_rgb(35_20_54/0.1)] hover:shadow-md focus-visible:-outline-offset-2">
            <div className="flex items-start justify-between gap-3">
              <dt className="text-xs font-semibold tracking-wide text-soft uppercase">{f.name}</dt>
              <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-soft text-brand"><f.icon size={19} /></span>
            </div>
            <dd className="mt-1 text-xl font-semibold tracking-tight sm:text-[1.65rem] sm:leading-9">{f.value}</dd>
            <p className="mt-2 text-soft group-hover:text-ink">{f.about}</p>
          </Link>
        ))}
      </dl>
      <div className="grid grid-cols-[minmax(0,1fr)] items-stretch gap-4 lg:grid-cols-5">
        <div className="lg:col-span-2 grid"><ValueByType rows={data.valuation!} /></div>
        <div className="lg:col-span-3 grid"><MovedPerDay rows={data.movements!} /></div>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] items-stretch gap-4 lg:grid-cols-5">
        <div className="lg:col-span-3 grid"><MovingShare rows={data.ageing!} /></div>
        <div className="lg:col-span-2 grid"><WorkOrders rows={data.register!} /></div>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] items-stretch gap-4 lg:grid-cols-2">
        <SalesOrders rows={data.orders!} />
        <PoolBars rows={data.valuation!} />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 xl:grid-cols-2">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <Panel id="waiting-for-you" title={tasks.length ? `Waiting for you: ${tasks.length}` : "Waiting for you"}>
          {tasks.length === 0 ? (
            <p className="flex items-center gap-3 px-4 py-6 text-soft"><CircleCheck size={20} aria-hidden className="text-brand" />Nothing is waiting for you.</p>
          ) : (
            <ul className="divide-y divide-dashed divide-line">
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
        <Panel title="Latest movements" action={<Link href="/store/movements" className="font-medium text-brand hover:underline">See all</Link>}>
          <ul className="divide-y divide-dashed divide-line">
            {data.movements!.slice(0, 9).map((m) => (
              <li key={m.id} className="flex items-baseline gap-4 px-4 py-2.5">
                <span className="min-w-0 flex-1"><span className="font-medium">{m.item_name}</span><span className="block truncate text-xs text-soft">{m.from_place} to {m.to_place} · {m.user_name}, {time(m.moved_at)}</span></span>
                <span className="num font-semibold">{kg(m.qty_kg)} kg</span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
      <p className="text-soft">Still to come: {modules.filter((m) => !m.href).map((m) => m.name).join(", ")}. Each will work from this same stock.</p>
    </>
  );
}

/** A greeting across the top, in the logo's colours, with what is waiting. */
function Welcome({ me, waiting }: { me: Person; waiting: number }) {
  const now = new Date(Date.now() + 5.5 * 36e5), hour = now.getUTCHours();
  const hello = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const day = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());
  return (
    <section aria-label="Welcome" className="ray flex flex-wrap items-center justify-between gap-x-8 gap-y-3 rounded-xl px-5 py-4 text-white shadow-[0_1px_4px_rgb(35_20_54/0.1)]">
      <div>
        <p className="text-sm font-semibold tracking-wide text-white/80 uppercase">{hello}</p>
        <p className="text-2xl font-semibold tracking-tight">{me.name}</p>
        <p className="text-white/80">{me.position_name} · {day}</p>
      </div>
      <button type="button" onClick={() => document.getElementById("waiting-for-you")?.scrollIntoView({ behavior: "smooth" })}
        className="rounded-full bg-white/15 px-4 py-2 font-medium hover:bg-white/25 focus-visible:outline-white">
        {waiting ? "See what is waiting for you" : "Nothing is waiting for you"}
      </button>
    </section>
  );
}

// Bar lengths are drawings, so a rounded number is fine here. Every figure shown is exact.
const share = (v: string, of: number) => `${Math.max(0.6, (Number(v) / of) * 100)}%`;
const track = "block h-full rounded-full";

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
              <span aria-hidden className="h-2.5 rounded-full bg-page"><span className={`${track} bg-chart group-hover:bg-brand-deep`} style={{ width: share(p.kg, most) }} /></span>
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
        <div aria-hidden className="flex h-5 gap-0.5 overflow-hidden rounded-full">
          {parts.filter((p) => !isZero(p.kg)).map((p) => <span key={p.key} title={`${p.name}: ${kg(p.kg)} kg`} className={p.color} style={{ width: share(p.kg, all) }} />)}
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
          {parts.map((p) => (
            <div key={p.key}>
              <dt className="flex items-center gap-1.5 text-xs text-soft"><span aria-hidden className={`size-2.5 rounded-full ${p.color}`} />{p.name}</dt>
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
  { name: "Raw material", pools: ["QUARANTINE", "RM", "CHIPS"], color: colors.purple },
  { name: "Finished goods", pools: ["FG"], color: colors.magenta },
  { name: "Washing & reusable", pools: ["WASHING", "REUSABLE"], color: colors.sun },
  { name: "Off batch, rejection & scrap", pools: ["OFF_BATCH", "REJECTION", "SCRAP"], color: colors.teal },
];
const kindOf = (pool: string) => kinds.find((k) => k.pools.includes(pool)) ?? kinds[0]!;
const pct = (part: number, all: number) => (all > 0 ? `${((part / all) * 100).toFixed(1)}%` : "0%");

/** Stock value split by kind: a ring with the total inside, every part named with its value beside it. */
function ValueByType({ rows }: { rows: Row[] }) {
  const parts = kinds.map((k) => {
    const mine = rows.filter((r) => kindOf(r.pool as string) === k);
    return { ...k, value: mine.reduce((a, r) => a + Number(r.value), 0), kg: addKg(mine.map((r) => r.kg)) };
  });
  const all = parts.reduce((a, p) => a + p.value, 0);
  return (
    <Panel title="Stock value by kind" note="At cost, in transit included." action={<Link href="/store/reports" className="font-medium text-brand hover:underline">Reports</Link>}>
      <div className="grid gap-5 px-4 py-5">
        <Donut label={parts.map((p) => `${p.name} ${pct(p.value, all)}`).join(", ")} parts={parts.map((p) => ({ name: p.name, value: p.value, color: p.color, text: `${wholeRupees(String(p.value))}, ${kg(p.kg)} kg (${pct(p.value, all)})` }))}
          total={<><text x="100" y="95" textAnchor="middle" className="fill-soft text-[11px]">Total</text><text x="100" y="116" textAnchor="middle" className="fill-ink text-[17px] font-semibold">{shortRupees(all)}</text></>} />
        <ul className="grid gap-x-5 gap-y-2.5 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          {parts.map((p) => (
            <li key={p.name} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-x-2">
              <span aria-hidden className="size-2.5 translate-y-px rounded-full" style={{ background: p.color }} />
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

/** Kg moved each day, over the days the latest movements cover (at most 14). */
function MovedPerDay({ rows }: { rows: Row[] }) {
  const ist = (t: string) => new Date(new Date(t).getTime() + 5.5 * 36e5).toISOString().slice(0, 10);
  const today = ist(new Date().toISOString());
  const days = Array.from({ length: 14 }, (_, i) => new Date(Date.parse(today) - (13 - i) * 864e5).toISOString().slice(0, 10));
  const per = new Map(days.map((d) => [d, [] as string[]]));
  for (const m of rows) per.get(ist(m.moved_at))?.push(m.qty_kg);
  const label = (d: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(d));
  const points = days.map((d) => { const sum = addKg(per.get(d)!); return { label: label(d), value: Number(sum), text: `${kg(sum)} kg in ${s(per.get(d)!.length, "movement")}` }; });
  const some = points.some((p) => p.value > 0);
  return (
    <Panel title="Stock moved each day" note="Kg moved in the last 14 days, from the latest 200 movements." action={<Link href="/store/movements" className="font-medium text-brand hover:underline">Movements</Link>}>
      <div className="px-4 py-4">
        {some ? <AreaChart label="Kg moved each day, last 14 days" points={points} /> : <p className="py-10 text-center text-soft">Nothing moved in the last 14 days.</p>}
      </div>
    </Panel>
  );
}

/** Moving against non-moving stock for each kind, as in the client's stock amount analysis. */
function MovingShare({ rows }: { rows: Row[] }) {
  const parts = kinds.map((k) => {
    const mine = rows.filter((r) => kindOf(r.pool as string) === k);
    const all = Number(addKg(mine.flatMap((r) => ages.map((a) => r[a.key]))));
    const still = Number(addKg(mine.map((r) => r.kg_non_moving)));
    return { name: k.name, all, still, moving: all - still };
  });
  const series = [{ name: "Moving", color: colors.violet }, { name: "Non-moving", color: colors.purple }];
  return (
    <Panel title="Moving and non-moving" note="Kg of each kind, against stock not moved for a while." action={<Link href="/store/reports" className="font-medium text-brand hover:underline">By item</Link>}>
      <div className="grid gap-3 px-4 py-4">
        <Key items={series} />
        <Columns label="Moving and non-moving kg for each kind of stock" series={series}
          groups={parts.map((p) => ({ name: p.name, values: [p.moving, p.still], texts: [`${kg(String(p.moving))} kg`, `${kg(String(p.still))} kg (${pct(p.still, p.all)})`] }))} />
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
      <ul className="grid gap-4 px-4 py-4">
        {parts.map((p) => (
          <li key={p.name}>
            <Link href="/production" className="group block">
              <span className="flex items-baseline justify-between gap-3">
                <span className={`font-medium ${p.name === "Late" && p.n ? "text-bad" : ""}`}>{p.name}</span>
                <span className="num text-xs"><b className="text-sm">{kg(String(p.kg))}</b> kg · {p.n}</span>
              </span>
              <span aria-hidden className="mt-1.5 block h-2.5 rounded-full bg-page"><span className={`${track} ${p.name === "Late" ? "bg-bad" : "bg-chart"} group-hover:opacity-80`} style={{ width: p.kg ? share(String(p.kg), most) : "0" }} /></span>
            </Link>
          </li>
        ))}
      </ul>
      {open.length === 0 && <p className="px-4 pb-4 text-soft">No work order is open.</p>}
    </Panel>
  );
}

/** Open sales orders: what has gone against what is left, biggest first. */
function SalesOrders({ rows }: { rows: Row[] }) {
  const open = rows.filter((o) => o.status === "open").sort((a, b) => Number(b.ordered_kg) - Number(a.ordered_kg)).slice(0, 6);
  const most = Math.max(1, ...open.map((o) => Number(o.ordered_kg) + Number(o.adjusted_kg)));
  return (
    <Panel title="Open sales orders" note="Kg dispatched, and what is left to send." action={<Link href="/sales/sales-orders" className="font-medium text-brand hover:underline">Sales orders</Link>}>
      <div className="grid gap-4 px-4 py-4">
        <Key items={[{ name: "Dispatched", color: colors.purple }, { name: "Balance", color: colors.soft }]} />
        {open.length === 0 ? <p className="text-soft">No sales order is open.</p> : (
          <ul className="grid gap-3.5">
            {open.map((o) => {
              const whole = Number(o.ordered_kg) + Number(o.adjusted_kg);
              return (
                <li key={o.id}>
                  <Link href="/sales/sales-orders" className="group block">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate"><span className="font-medium">{o.party}</span> <span className="text-xs text-soft">{o.so_no} · {o.item_name}</span></span>
                      <span className="num text-xs">{o.days_over > 0 && !isZero(o.balance_kg) && <b className="mr-2 text-bad">{o.days_over} days late</b>}<b className="text-sm">{kg(o.dispatched_kg)}</b> of {kg(String(whole))} kg</span>
                    </span>
                    <span aria-hidden title={`Dispatched ${kg(o.dispatched_kg)} kg, balance ${kg(o.balance_kg)} kg`} className="mt-1.5 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-page" style={{ width: share(String(whole), most) }}>
                      {!isZero(o.dispatched_kg) && <span className="bg-chart" style={{ width: share(o.dispatched_kg, whole) }} />}
                      {!isZero(o.balance_kg) && <span className="bg-age-1" style={{ width: share(o.balance_kg, whole) }} />}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Panel>
  );
}
