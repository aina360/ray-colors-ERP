"use client";
// Tasks, meetings and calls on the days they belong to: a task on the day it is due, the others on the day they were held.
import { CalendarDays, ChevronLeft, ChevronRight, ClipboardCheck, Plus } from "lucide-react";
import { useState } from "react";
import type { Row } from "../../shared/lib";
import { Actions, type ScreenProps } from "../../shared/module-page";
import { Select } from "../../shared/pickers";
import { useMe } from "../../shared/shell";
import { Button, Panel } from "../../shared/ui";
import { About, dayOf, useNewTask } from "./activities";
import { Entry, finishForm, isOurs, seg, today, useSome, Whose } from "./common";

const KINDS = [["task", "Tasks", "bg-brand", "bg-brand-soft text-brand-deep"], ["meeting", "Meetings", "bg-emerald-500", "bg-emerald-50 text-emerald-900"], ["call", "Calls", "bg-sun", "bg-warn-soft text-warn"]] as const;
const plus = (d: string, n: number) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const monday = (d: string) => plus(d, -((new Date(d).getUTCDay() + 6) % 7));
const month = (d: string, n: number) => { const [y, m] = d.split("-").map(Number); return new Date(Date.UTC(y!, m! - 1 + n, 1)).toISOString().slice(0, 10); };
const say = (d: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", ...o }).format(new Date(d));
const on = (a: Row): string | null => (a.kind === "task" ? a.due_on : a.happened_at && dayOf(a.happened_at));

export function Calendar(props: ScreenProps) {
  const { data, open, go } = props;
  const { me } = useMe();
  const now = today(), add = useNewTask(props, "the calendar");
  const [span, setSpan] = useState<"month" | "week">("month");
  const [day, setDay] = useState(now);
  const [kinds, setKinds] = useState<string[]>(["task", "meeting", "call"]);
  const every = [...data.tasks!, ...data.meetings!, ...data.calls!];
  const who = (a: Row) => String(a.by_id ?? a.by_name);
  const [whose, setWhose] = useState("all");
  const people = [...new Map(every.map((a) => [who(a), a.by_name as string]))].sort((a, b) => Number(b[0] === me.id) - Number(a[0] === me.id) || a[1].localeCompare(b[1]));
  const first = span === "month" ? monday(`${day.slice(0, 8)}01`) : monday(day);
  const last = span === "month" ? plus(monday(plus(month(day, 1), -1)), 6) : plus(first, 6);
  const days: string[] = [];
  for (let d = first; d <= last; d = plus(d, 1)) days.push(d);
  // What is in the days shown, before a kind is left out, so that each kind can say how many it has.
  const within = every.filter((a) => { const d = on(a); return d && d >= first && d <= last && (whose === "all" || who(a) === whose); });
  const at = new Map<string, Row[]>();
  for (const a of within) if (kinds.includes(a.kind)) at.set(on(a)!, [...(at.get(on(a)!) ?? []), a]);
  const move = (n: number) => setDay(span === "month" ? month(day, n) : plus(day, 7 * n));
  const [entries, more] = useSome(at.get(day) ?? []);
  const most = span === "month" ? 3 : 12;
  const arrow = "grid size-9 place-items-center rounded-[0.625rem] border border-line bg-panel text-soft hover:bg-page hover:text-ink";
  return (
    <>
      <Actions><Button tone="main" onClick={() => add()}><Plus size={16} aria-hidden />New task</Button></Actions>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Show" className="flex rounded-xl border border-line bg-line/40 p-1">{(["month", "week"] as const).map((s) => <button key={s} type="button" aria-pressed={span === s} onClick={() => setSpan(s)} className={seg(span === s)}>{s === "month" ? "Month" : "Week"}</button>)}</div>
        {KINDS.map(([k, label, dot]) => { const is = kinds.includes(k); return (
          <button key={k} type="button" aria-pressed={is} onClick={() => setKinds(is ? kinds.filter((x) => x !== k) : [...kinds, k])} className={`flex items-center gap-2 rounded-full border px-3 py-1 text-[0.8125rem] font-medium max-sm:py-2 ${is ? "border-edge bg-panel text-ink" : "border-line text-soft line-through opacity-70"}`}>
            <span aria-hidden className={`size-2 rounded-full ${dot}`} />{label} <span className="font-normal text-soft tabular-nums">{within.filter((a) => a.kind === k).length}</span>
          </button>
        ); })}
        {people.length > 1 && <Select label="Whose" value={whose} onChange={setWhose} className="h-9 min-w-36 rounded-[0.625rem] border border-line bg-panel px-3 text-sm font-medium" options={[{ value: "all", label: "Everyone" }, ...people.map(([value, name]) => ({ value, label: value === me.id ? "Mine" : name }))]} />}
        <div className="ml-auto flex items-center gap-2">
          <Button onClick={() => setDay(now)}>Today</Button>
          <button type="button" aria-label="Earlier" onClick={() => move(-1)} className={arrow}><ChevronLeft size={17} aria-hidden /></button>
          <h2 aria-live="polite" className="min-w-40 text-center font-semibold">{span === "month" ? say(day, { month: "long", year: "numeric" }) : `${say(first, { day: "numeric", month: "short" })} – ${say(last, { day: "numeric", month: "short", year: "numeric" })}`}</h2>
          <button type="button" aria-label="Later" onClick={() => move(1)} className={arrow}><ChevronRight size={17} aria-hidden /></button>
        </div>
      </div>

      <section aria-label="Calendar" className="overflow-hidden rounded-xl border border-line bg-panel">
        <div aria-hidden className="grid grid-cols-7 border-b border-line bg-page/70 text-center text-xs font-semibold text-soft">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <span key={d} className="py-2">{d}</span>)}</div>
        <div className="grid grid-cols-7 [&>button]:border-t [&>button]:border-l [&>button]:border-line [&>button:nth-child(-n+7)]:border-t-0 [&>button:nth-child(7n+1)]:border-l-0">
          {days.map((d) => {
            const list = at.get(d) ?? [];
            return (
              <button key={d} type="button" aria-pressed={d === day} aria-label={`${say(d, { day: "numeric", month: "long" })}, ${list.length} ${list.length === 1 ? "entry" : "entries"}`} onClick={() => setDay(d)}
                className={`flex min-w-0 flex-col items-stretch gap-1 p-1.5 text-left hover:bg-page/70 ${span === "month" ? "min-h-16 sm:min-h-28" : "min-h-24 sm:min-h-80"} ${d === day ? "bg-brand-soft/60" : ""} ${span === "month" && d.slice(0, 7) !== day.slice(0, 7) ? "text-soft/70" : ""}`}>
                <span className={`grid size-6 place-items-center self-start rounded-full text-xs font-semibold ${d === now ? "bg-brand text-white" : ""}`}>{Number(d.slice(8))}</span>
                {list.slice(0, most).map((a) => <span key={a.id} className={`truncate rounded-md px-1.5 py-0.5 text-[0.6875rem] font-medium max-sm:hidden ${a.kind === "task" && !a.is_open ? "line-through opacity-60" : ""} ${KINDS.find(([k]) => k === a.kind)![3]}`}>{a.kind === "task" ? a.subject : a.company ?? a.person}</span>)}
                {list.length > most && <span className="px-1.5 text-[0.6875rem] font-medium text-soft max-sm:hidden">+{list.length - most} more</span>}
                {list.length > 0 && <span className="text-center text-xs font-semibold text-brand sm:hidden">{list.length}</span>}
              </button>
            );
          })}
        </div>
      </section>

      <Panel title={say(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}>
        {entries.length === 0 && <p className="flex items-center justify-center gap-2 px-4 py-10 text-soft">{day >= now ? <CalendarDays size={17} aria-hidden /> : <ClipboardCheck size={17} aria-hidden />}Nothing on this day.</p>}
        <ul className="divide-y divide-line">{entries.map((a) => <Entry key={a.id} a={a} about={<span className="flex flex-wrap items-center gap-2"><About a={a} go={go} /><Whose r={a} several={every.some((x) => !isOurs(x))} /></span>} onDone={() => open(finishForm(a))} />)}</ul>
        {more}
      </Panel>
    </>
  );
}
