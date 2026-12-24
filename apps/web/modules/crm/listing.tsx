"use client";
// The layout of every list in Sales, Activities and Masters, after Aina CRM: tabs with counts, a card with the search,
// filters, order and columns, and the same rows as a list or on a board.
import { ArrowDownUp, Check, ChevronDown, Columns3, Kanban, LayoutGrid, List as ListIcon, Plus, SlidersHorizontal, X, type LucideIcon } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";
import { initials, isZero, sumKg, wholeRupees, type Row } from "../../shared/lib";
import { Actions } from "../../shared/module-page";
import { Select } from "../../shared/pickers";
import { useMe } from "../../shared/shell";
import { Button, findIn, SearchBox, Table } from "../../shared/ui";
import { OURS, seg, Tabs, today, useSome } from "./common";

/** several: rows of more than one business are listed, so each should say whose it is. */
export type Column = { label: string; num?: boolean; td?: string; cell: (r: Row, several: boolean) => ReactNode };
export type View = { value: string; label: string; is: (r: Row) => boolean };
/** Rows are grouped by of; a row without it is under none. order puts the usual ones first, in that order. */
export type Group = { label: string; of: (r: Row) => string | null | undefined; order?: string[]; none?: string; /** Shown under the search as its own dropdown, not among the filters. */ pill?: boolean };
export type Order = { label: string; by?: (a: Row, b: Row) => number };
/** One column of the board. drop is what happens when a card is put here; without it none can be. */
export type Lane = View & { dot: string; drop?: (r: Row) => void; note?: (rows: Row[]) => string | false };
export type Board = { lanes?: Lane[]; moves?: (r: Row) => boolean; card: (r: Row, several: boolean) => ReactNode };

/** Compares by one column. Rows without it come last either way. */
export const by = (key: string, turn: 1 | -1 = 1, num = false) => (a: Row, b: Row) => {
  const x = a[key] ?? "", y = b[key] ?? "";
  if (x === "" || y === "") return x === y ? 0 : x === "" ? 1 : -1;
  return turn * (num ? Number(x) - Number(y) : String(x).localeCompare(String(y), "en", { sensitivity: "base", numeric: true }));
};
/** What the cards of a lane are worth together, unless that is nothing. */
export const sumOf = (key: string) => (rows: Row[]) => { const all = sumKg(rows.map((r) => r[key])); return !isZero(all) && `Together ${wholeRupees(all)}`; };
/** The chip for rows whose next follow-up is over. */
export const LATE = { label: "Late follow-up", is: (r: Row) => !!r.next_on && r.next_on < today() };

export const Owner = ({ name }: { name?: string | null }) => (name ? (
  <span className="flex items-center gap-2 whitespace-nowrap"><span aria-hidden className="-my-1 grid size-7 shrink-0 place-items-center rounded-full bg-brand-soft text-[0.6875rem] font-semibold text-brand-deep">{initials(name)}</span>{name}</span>
) : <span className="text-soft">–</span>);
export const Name = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => <button type="button" className="text-left font-medium hover:text-brand hover:underline" onClick={onClick}>{children}</button>;

/** The rows of a table made of columns. */
export const Rows = ({ rows, columns, several = false, empty }: { rows: Row[]; columns: Column[]; several?: boolean; empty: string }) => (
  <Table head={columns.map((c) => (c.num ? { n: c.label } : c.label))} empty={empty}>
    {rows.map((r) => <tr key={r.id} className={r.is_active === false ? "text-soft" : ""}>{columns.map((c) => <td key={c.label} className={`${c.num ? "num" : ""} ${c.td ?? ""}`}>{c.cell(r, several)}</td>)}</tr>)}
  </Table>
);

/** A small square button that opens a panel under it. */
function Pop({ label, icon: Icon, n, children }: { label: string; icon: LucideIcon; n?: number; children: () => ReactNode }) {
  const id = useId();
  const at = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const place = () => {
    const b = at.current!.getBoundingClientRect(), l = box.current!;
    l.style.top = `${b.bottom + 6}px`;
    l.style.maxHeight = `${Math.max(200, window.innerHeight - b.bottom - 18)}px`;
    l.style.left = `${Math.max(8, Math.min(b.right - l.offsetWidth, window.innerWidth - l.offsetWidth - 8))}px`;
  };
  return (
    <>
      <button ref={at} type="button" aria-label={n ? `${label}, ${n} chosen` : label} title={label} popoverTarget={id} className={`relative grid size-9 place-items-center rounded-[0.625rem] border bg-panel hover:bg-page ${n ? "border-brand text-brand" : "border-line text-soft hover:text-ink"}`}>
        <Icon size={16} aria-hidden />{!!n && <span aria-hidden className="absolute -top-1.5 -right-1.5 min-w-4.5 rounded-full bg-brand px-1 text-center text-[0.6875rem] leading-4.5 font-semibold text-white">{n}</span>}
      </button>
      <div ref={box} id={id} popover="auto" onToggle={(e) => { setOpen(e.newState === "open"); if (e.newState === "open") requestAnimationFrame(() => box.current && place()); }} className="m-0 w-64 overflow-y-auto rounded-xl border border-line bg-panel p-2 text-sm text-ink shadow-[0_12px_32px_rgb(35_20_54/0.18)]">
        {open && children()}
      </div>
    </>
  );
}
const Tick = ({ on, type, onClick, children }: { on: boolean; type: "checkbox" | "radio"; onClick: () => void; children: ReactNode }) => (
  <button type="button" role={type} aria-checked={on} onClick={onClick} className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-page max-sm:py-2.5">
    {type === "checkbox" ? <span aria-hidden className={`grid size-4 shrink-0 place-items-center rounded border ${on ? "border-brand bg-brand text-white" : "border-edge"}`}>{on && <Check size={12} strokeWidth={3} />}</span> : <Check size={15} aria-hidden className={on ? "shrink-0 text-brand" : "invisible shrink-0"} />}
    {children}
  </button>
);
const PopHead = ({ children }: { children: ReactNode }) => <p className="px-2 pt-1 pb-1.5 text-[0.6875rem] font-semibold tracking-wider text-soft uppercase">{children}</p>;

const NONE = "(none)";
const keyOf = (g: Group, r: Row) => g.of(r) || NONE;
/** What is there to choose in a group, with how many rows each has. */
function found(g: Group, rows: Row[]) {
  const n = new Map<string, number>();
  for (const r of rows) n.set(keyOf(g, r), (n.get(keyOf(g, r)) ?? 0) + 1);
  const at = (v: string) => { const i = g.order?.indexOf(v) ?? -1; return v === NONE ? 1e6 : i < 0 ? 1e5 : i; };
  return [...n].map(([value, count]) => ({ value, count, label: value === NONE ? (g.none ?? "Not known") : value })).sort((a, b) => at(a.value) - at(b.value) || b.count - a.count || a.label.localeCompare(b.label));
}

type Kept = { view: string; tab: string; business: string; whose: string; text: string; chips: string[]; picks: Record<string, string[]>; order: number; hidden: string[] };
// What was chosen on each list, so that coming back from a record finds it as it was. A reload empties it.
const kept: Record<string, Kept> = {};
// List or board, and the columns, are remembered on this computer.
const saved = (id: string): Partial<Kept> => { try { return JSON.parse(localStorage.getItem(`list-${id}`) ?? "{}"); } catch { return {}; } };

export function Listing({ id, rows, noun, search, tabs, start, whose, groups = [], chips = [], orders, columns, board, add, empty }: {
  id: string; rows: Row[]; /** For example tasks. */ noun: string; search: { label: string; in: string[] };
  tabs?: View[]; start?: string;
  /** A dropdown beside the tabs for whose they are. of gives an id, or a name where there is none. */
  whose?: { of: (r: Row) => string; name: (r: Row) => string; start?: string };
  groups?: Group[]; chips?: { label: string; is: (r: Row) => boolean }[]; orders?: Order[]; columns: Column[]; board?: Board;
  add?: { label: string; onClick: () => void }; empty: { icon: LucideIcon; title: string; text: string };
}) {
  const { me } = useMe();
  const plain: Kept = { view: "list", tab: "", business: "all", whose: "all", text: "", chips: [], picks: {}, order: 0, hidden: [] };
  const [s, setS] = useState<Kept>(() => kept[id] ?? { ...plain, tab: start ?? tabs?.[0]!.value ?? "", whose: whose?.start ?? "all", ...saved(id) });
  const set = (part: Partial<Kept>) => {
    const next = { ...s, ...part };
    kept[id] = next;
    setS(next);
    if (part.view || part.hidden) try { localStorage.setItem(`list-${id}`, JSON.stringify({ view: next.view, hidden: next.hidden })); } catch { /* a browser that keeps nothing still works */ }
  };
  const onBoard = s.view === "board" && !!board;
  // The lanes of a board are what the tabs would choose, so the tabs step aside.
  const tab = onBoard && board.lanes ? undefined : tabs?.find((t) => t.value === s.tab) ?? tabs?.[0];

  const businesses = [...new Set(rows.map((r) => r.business as string).filter(Boolean))].sort((a, b) => Number(b === OURS) - Number(a === OURS) || a.localeCompare(b));
  const several = businesses.some((b) => b !== OURS);
  const ofBusiness = rows.filter((r) => s.business === "all" || !businesses.includes(s.business) || r.business === s.business);
  const picked = (r: Row, but?: Group) => groups.every((g) => g === but || !s.picks[g.label]?.length || s.picks[g.label]!.includes(keyOf(g, r))) && chips.every((c) => !s.chips.includes(c.label) || c.is(r));
  const narrowed = findIn(ofBusiness.filter((r) => picked(r)), search.in, s.text);
  const theirs = whose && s.whose !== "all" ? narrowed.filter((r) => whose.of(r) === s.whose) : narrowed;
  const order = (orders?.[s.order] ?? orders?.[0])?.by;
  const shown = (tab ? theirs.filter(tab.is) : theirs).slice();
  if (order) shown.sort(order);

  const pick = (g: Group, v: string) => { const now = s.picks[g.label] ?? []; set({ picks: { ...s.picks, [g.label]: now.includes(v) ? now.filter((x) => x !== v) : [...now, v] } }); };
  const boxes = groups.filter((g) => !g.pill), pills = groups.filter((g) => g.pill && found(g, rows).length > 1);
  const chosen = boxes.reduce((n, g) => n + (s.picks[g.label]?.length ?? 0), 0);
  const narrow = chosen + s.chips.length + pills.filter((g) => s.picks[g.label]?.length).length + Number(!!s.text) + Number(s.business !== "all");
  const clear = () => set({ picks: {}, chips: [], text: "", business: "all", whose: "all" });
  const visible = columns.filter((c) => !s.hidden.includes(c.label));
  const chip = (on: boolean) => `rounded-full border px-3 py-1 text-[0.8125rem] font-medium whitespace-nowrap max-sm:py-2 ${on ? "border-brand bg-brand-soft text-brand-deep" : "border-line bg-panel text-soft hover:text-ink"}`;
  const people = whose ? [...new Map(rows.map((r) => [whose.of(r), whose.name(r)]))].sort((a, b) => Number(b[0] === me.id) - Number(a[0] === me.id) || a[1].localeCompare(b[1])) : [];
  const second = businesses.length > 1 || chips.length > 0 || pills.length > 0;

  return (
    <>
      {add && <Actions><Button tone="main" onClick={add.onClick}><Plus size={16} aria-hidden />{add.label}</Button></Actions>}
      {(tab || people.length > 1 || board) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {tab && <Tabs label="Show" value={tab.value} set={(v) => set({ tab: v })} items={tabs!.map((t) => ({ value: t.value, label: t.label, n: theirs.filter(t.is).length }))} />}
          <div className="ml-auto flex items-center gap-2 max-sm:ml-0 max-sm:w-full max-sm:justify-between">
            {people.length > 1 && <Select label={`Whose ${noun}`} value={s.whose} onChange={(v) => set({ whose: v })} className="h-10 min-w-40 rounded-[0.625rem] border border-line bg-panel px-3 text-sm font-medium"
              options={[{ value: "all", label: `All ${noun}` }, ...people.map(([value, name]) => ({ value, label: value === me.id ? `My ${noun}` : name }))]} />}
            {board && (
              <div role="group" aria-label="Layout" className="flex rounded-xl border border-line bg-line/40 p-1">
                {([["list", "List", ListIcon], ["board", board.lanes ? "Board" : "Cards", board.lanes ? Kanban : LayoutGrid]] as const).map(([v, label, Icon]) => (
                  <button key={v} type="button" aria-pressed={(v === "board") === onBoard} onClick={() => set({ view: v })} className={seg((v === "board") === onBoard)}><Icon size={15} aria-hidden />{label}</button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <section aria-label={noun} className={onBoard ? "grid min-w-0 gap-4" : "min-w-0 overflow-hidden rounded-xl border border-line bg-panel"}>
        <div className={onBoard ? "rounded-xl border border-line bg-panel" : "border-b border-line"}>
          <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
            <SearchBox label={search.label} value={s.text} set={(text) => set({ text })} className="sm:w-80" />
            <div className="ml-auto flex items-center gap-2">
              <span aria-live="polite" className="mr-1 text-[0.8125rem] whitespace-nowrap text-soft tabular-nums">{shown.length} {shown.length === 1 ? "result" : "results"}</span>
              {boxes.length > 0 && <Pop label="Filters" icon={SlidersHorizontal} n={chosen}>{() => <>
                <div className="flex items-center justify-between"><PopHead>Filters</PopHead>{chosen > 0 && <button type="button" onClick={() => set({ picks: Object.fromEntries(pills.map((g) => [g.label, s.picks[g.label] ?? []])) })} className="rounded px-2 text-xs font-medium text-brand hover:underline">Clear</button>}</div>
                {boxes.map((g, i) => (
                  <details key={g.label} open={i === 0 || !!s.picks[g.label]?.length} className="group border-t border-line py-1">
                    <summary className="flex cursor-pointer list-none items-center justify-between rounded-lg px-2 py-1.5 font-medium hover:bg-page">{g.label}<ChevronDown size={15} aria-hidden className="text-soft group-open:rotate-180" /></summary>
                    <div className="max-h-56 overflow-y-auto">{found(g, ofBusiness.filter((r) => picked(r, g))).map((o) => <Tick key={o.value} type="checkbox" on={!!s.picks[g.label]?.includes(o.value)} onClick={() => pick(g, o.value)}><span className="min-w-0 flex-1 truncate">{o.label}</span><span className="text-xs text-soft tabular-nums">{o.count}</span></Tick>)}</div>
                  </details>
                ))}
              </>}</Pop>}
              {orders && <Pop label="Sort" icon={ArrowDownUp}>{() => <><PopHead>Sort by</PopHead>{orders.map((o, i) => <Tick key={o.label} type="radio" on={i === s.order} onClick={() => set({ order: i })}>{o.label}</Tick>)}</>}</Pop>}
              {!onBoard && <span className="max-sm:hidden"><Pop label="Columns" icon={Columns3}>{() => <><PopHead>Columns</PopHead>{columns.slice(1).filter((c) => c.label).map((c) => <Tick key={c.label} type="checkbox" on={!s.hidden.includes(c.label)} onClick={() => set({ hidden: s.hidden.includes(c.label) ? s.hidden.filter((h) => h !== c.label) : [...s.hidden, c.label] })}>{c.label}</Tick>)}</>}</Pop></span>}
            </div>
          </div>
          {second && (
            <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2.5">
              {businesses.length > 1 && [{ value: "all", label: "All businesses" }, ...businesses.map((b) => ({ value: b, label: b }))].map((b) => <button key={b.value} type="button" aria-pressed={s.business === b.value} onClick={() => set({ business: b.value })} className={chip(s.business === b.value)}>{b.label}</button>)}
              {businesses.length > 1 && chips.length + pills.length > 0 && <span aria-hidden className="mx-1 h-5 w-px bg-line" />}
              {chips.map((c) => { const on = s.chips.includes(c.label); return <button key={c.label} type="button" aria-pressed={on} onClick={() => set({ chips: on ? s.chips.filter((x) => x !== c.label) : [...s.chips, c.label] })} className={chip(on)}>{c.label}</button>; })}
              {pills.map((g) => <Select key={g.label} label={g.label} value={s.picks[g.label]?.[0] ?? ""} onChange={(v) => set({ picks: { ...s.picks, [g.label]: v ? [v] : [] } })} className={chip(!!s.picks[g.label]?.length)}
                options={[{ value: "", label: `${g.label}: all` }, ...found(g, ofBusiness).map((o) => ({ value: o.value, label: `${o.label} (${o.count})` }))]} />)}
              {narrow > 0 && <button type="button" onClick={clear} className="flex items-center gap-1 rounded-full px-2 py-1 text-[0.8125rem] font-medium text-soft hover:text-ink"><X size={14} aria-hidden />Clear all</button>}
            </div>
          )}
        </div>
        {rows.length === 0 ? <Empty {...empty} add={add} boxed={onBoard} />
          : onBoard && board.lanes ? <Lanes lanes={board.lanes} rows={shown} moves={board.moves} card={(r) => board.card(r, several)} />
          : shown.length === 0 ? <div className="grid justify-items-center gap-3 px-4 py-14 text-center text-soft"><p>{narrow ? "Nothing matches." : `No ${noun} here.`}</p>{narrow > 0 && <Button small onClick={clear}>Clear the filters</Button>}</div>
          : onBoard ? <Cards rows={shown} card={(r) => board.card(r, several)} />
          : <Some key={`${s.tab}|${s.business}|${s.whose}|${s.order}`} rows={shown}>{(some) => <Rows rows={some} columns={visible} several={several} empty="" />}</Some>}
      </section>
    </>
  );
}
function Some({ rows, step, children }: { rows: Row[]; step?: number; children: (rows: Row[]) => ReactNode }) {
  const [some, more] = useSome(rows, step);
  return <>{children(some)}{more}</>;
}

export function Empty({ icon: Icon, title, text, add, boxed }: { icon: LucideIcon; title: string; text: string; add?: { label: string; onClick: () => void }; boxed?: boolean }) {
  return (
    <div className={`grid justify-items-center gap-2 px-4 py-14 text-center ${boxed ? "rounded-xl border border-line bg-panel" : ""}`}>
      <span className="mb-2 grid size-13 place-items-center rounded-2xl bg-brand text-white"><Icon size={24} aria-hidden /></span>
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="max-w-md text-soft">{text}</p>
      {add && <Button tone="main" className="mt-3" onClick={add.onClick}><Plus size={16} aria-hidden />{add.label}</Button>}
    </div>
  );
}

const Cards = ({ rows, card }: { rows: Row[]; card: (r: Row) => ReactNode }) => (
  <Some rows={rows}>{(some) => <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{some.map((r) => <li key={r.id} className="rounded-xl border border-line bg-panel p-4">{card(r)}</li>)}</ul>}</Some>
);

/** The board. A card can be dragged where a lane takes it; its own button does the same, for a keyboard or a phone. */
function Lanes({ lanes, rows, moves, card }: { lanes: Lane[]; rows: Row[]; moves?: (r: Row) => boolean; card: (r: Row) => ReactNode }) {
  const [held, setHeld] = useState<Row>();
  const [over, setOver] = useState<string>();
  return (
    <div className="flex snap-x items-start gap-4 overflow-x-auto pb-3">
      {lanes.map((l) => {
        const own = rows.filter(l.is), takes = !!held && !!l.drop && !l.is(held);
        return (
          <section key={l.value} aria-label={l.label}
            onDragOver={(e) => { if (takes) { e.preventDefault(); setOver(l.value); } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(undefined); }}
            onDrop={(e) => { e.preventDefault(); const r = held; setHeld(undefined); setOver(undefined); if (takes) l.drop!(r!); }}
            className={`w-72 shrink-0 snap-start rounded-xl border p-3 ${takes && over === l.value ? "border-brand bg-brand-soft" : "border-line bg-line/35"}`}>
            <header className="flex items-center gap-2 px-1 pb-2.5"><span aria-hidden className={`size-2.5 shrink-0 rounded-full ${l.dot}`} /><h2 className="truncate text-sm font-semibold">{l.label}</h2><span className="ml-auto text-xs text-soft tabular-nums">{own.length}</span></header>
            {l.note?.(own) && <p className="-mt-1.5 px-1 pb-2.5 text-xs text-soft">{l.note(own)}</p>}
            {own.length === 0 && <p className="rounded-lg border border-dashed border-edge/70 px-3 py-6 text-center text-[0.8125rem] text-soft">{takes ? "Drop it here" : "Nothing here"}</p>}
            <Some rows={own} step={15}>{(some) => <ul className="grid gap-2.5">{some.map((r) => (
              <li key={r.id} draggable={moves?.(r) ?? false} onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(r.id)); setHeld(r); }} onDragEnd={() => { setHeld(undefined); setOver(undefined); }}
                className={`rounded-lg border border-line bg-panel p-3 text-sm shadow-[0_1px_2px_rgb(35_20_54/0.06)] ${moves?.(r) ? "cursor-grab active:cursor-grabbing" : ""} ${held === r ? "opacity-50" : ""}`}>{card(r)}</li>
            ))}</ul>}</Some>
          </section>
        );
      })}
    </div>
  );
}
/** The usual card: a name, a line under it, a few words, then badges and whose it is. */
export const Card = ({ title, sub, text, badges, owner, foot }: { title: ReactNode; sub?: ReactNode; text?: ReactNode; badges?: ReactNode; owner?: string | null; foot?: ReactNode }) => (
  <div className="grid gap-1.5">
    <div className="break-words">{title}</div>
    {sub && <div className="text-[0.8125rem] text-soft">{sub}</div>}
    {text && <p className="line-clamp-2 text-[0.8125rem]">{text}</p>}
    {badges && <div className="flex flex-wrap items-center gap-1.5">{badges}</div>}
    {(owner || foot) && <div className="mt-1 flex items-center justify-between gap-2 border-t border-line pt-2 text-[0.8125rem] text-soft"><Owner name={owner} />{foot}</div>}
  </div>
);
