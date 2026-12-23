"use client";
// What the screens for customers share: the history of a record, the forms that write to it, and long tables.
import { ArrowLeft, CalendarClock, Check, MessageSquareText, PhoneCall, PhoneIncoming, PhoneMissed, PhoneOutgoing, Shuffle, StickyNote, Users, type LucideIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { day, getList, time, type Row } from "../../shared/lib";
import type { ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, Panel, type FormSpec } from "../../shared/ui";

export type On = { kind: "lead" | "party" | "contact" | "deal" | "quote"; id: string; name: string };
type Tone = "plain" | "good" | "warn" | "bad";
export const LEAD: Record<string, { label: string; tone: Tone }> = {
  new: { label: "New inquiry", tone: "warn" }, contacted: { label: "Contacted", tone: "plain" }, won: { label: "Won", tone: "good" }, not_relevant: { label: "Not relevant", tone: "bad" },
};
export const STAGES: Record<string, { label: string; tone: Tone }> = {
  inquiry: { label: "Inquiry received", tone: "warn" }, rnd: { label: "R&D", tone: "warn" }, trial: { label: "Trial sample sent", tone: "warn" }, quotation: { label: "Quotation", tone: "warn" },
  won: { label: "Won", tone: "good" }, lost: { label: "Lost", tone: "bad" },
};
export const OURS = "Ray Colors";
/** Darteno and Ray Nano shared the Zoho account. Their records are kept as they were there, for Management only. */
export const isOurs = (r: Row) => r.business === OURS;
export const Whose = ({ r, several = true }: { r: Row; several?: boolean }) => (several && !isOurs(r) ? <Badge>{r.business}</Badge> : null);
export const Kept = ({ r, what }: { r: Row; what: string }) => (isOurs(r) ? null : <p className="border-t border-line px-4 py-3 text-xs text-soft">This is {r.business}&apos;s {what}, kept as it was in Zoho. Only Management sees it.</p>);
/** Tabs for the business, only when there is more than one to choose from; and whether to name it on each row. */
export function useBusiness(rows: Row[]) {
  const [business, set] = useState("all");
  const all = [...new Set(rows.map((r) => r.business as string))].sort((a, b) => Number(b === OURS) - Number(a === OURS) || a.localeCompare(b));
  const tabs = all.length > 1 && <Tabs label="Business" value={business} set={set} items={[{ value: "all", label: "All businesses", n: rows.length }, ...all.map((b) => ({ value: b, label: b, n: rows.filter((r) => r.business === b).length }))]} />;
  return [rows.filter((r) => business === "all" || r.business === business), tabs, all.some((b) => b !== OURS)] as const;
}
/** The words the other businesses use for a step, where they differ from ours. */
export const leadStatus = (l: Row) => ({ ...LEAD[l.status]!, ...(l.status_name && l.status !== "won" ? { label: l.status_name as string } : {}) });
export const dealStage = (d: Row) => ({ ...STAGES[d.stage]!, ...(d.stage_name ? { label: d.stage_name as string } : {}) });
/** What Zoho kept that has no place of its own here. */
export const extras = (r: Row): [string, ReactNode][] => Object.entries((r.extra ?? {}) as Record<string, string>);
export const SOURCES = ["Trade Show", "Cold Call", "External Referral", "Public Relations", "Sales Email Alias", "Chat", "Website", "Other"];
export const choices = (list: string[], none = "Not known") => [{ value: "", label: none }, ...list.map((s) => ({ value: s, label: s }))];
/** The customers still in use, for a dropdown. */
export const customers = (rows: Row[]) => rows.filter((p) => p.is_active && isOurs(p)).map((p) => ({ value: p.id as string, label: p.city ? `${p.name} · ${p.city}` : p.name as string }));
export const today = () => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
export const people = (rows: Row[]) => rows.map((p) => ({ value: p.id as string, label: p.name as string }));
/** The person signed in when they can own things, otherwise the first who can. */
export const ownerOr = (rows: Row[], mine: string, now?: string) => now ?? rows.find((p) => p.id === mine)?.id ?? rows[0]?.id ?? "";

export const Phone = ({ v }: { v: string | null }) => (v ? <a href={`tel:${v.replace(/[^\d+]/g, "")}`} className="whitespace-nowrap hover:text-brand hover:underline">{v}</a> : null);
export const Mail = ({ v }: { v: string | null }) => (v ? <a href={`mailto:${v}`} className="break-all hover:text-brand hover:underline">{v}</a> : null);

/** The first rows of a long list, and a button for more. */
export function useSome<T>(rows: T[], step = 50): [T[], ReactNode] {
  const [n, setN] = useState(step);
  const more = rows.length > n && <div className="flex items-center justify-center gap-3 border-t border-line p-3 text-soft">{n} of {rows.length} <Button small onClick={() => setN(n + step * 2)}>Show more</Button></div>;
  return [rows.slice(0, n), more];
}

/** One choice out of a few, with how many there are of each. */
export function Tabs({ label, value, set, items }: { label: string; value: string; set: (v: string) => void; items: { value: string; label: string; n: number }[] }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {items.map((i) => (
        <button key={i.value} type="button" aria-pressed={value === i.value} onClick={() => set(i.value)}
          className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${value === i.value ? "border-brand bg-brand-soft text-brand-deep" : "border-line bg-panel text-soft hover:text-ink"}`}>
          {i.label} <span className="ml-1 font-semibold tabular-nums">{i.n}</span>
        </button>
      ))}
    </div>
  );
}

export const Next = ({ on }: { on: string | null }) => (on ? <span className={`whitespace-nowrap ${on < today() ? "font-medium text-bad" : ""}`}>{day(on)}</span> : <span className="text-soft">–</span>);

// ------------------------------------------------------------- writing to it

export const logForm = (on: On): FormSpec => ({
  title: `Log a call or a note: ${on.name}`, wide: true, extra: () => null, action: "crm/log", button: "Save", done: "Saved",
  fields: [
    { name: "kind", label: "What it was", type: "select", options: [{ value: "out", label: "I called them" }, { value: "in", label: "They called" }, { value: "missed", label: "Missed call" }, { value: "meeting", label: "Meeting or visit" }, { value: "note", label: "Only a note" }] },
    { name: "outcome", label: "Result of the call", type: "select", optional: true, options: choices(["Interested", "Not interested", "No answer", "Asked for more", "Asked to call back"], "–") },
    { name: "nextOn", label: "Next follow-up", type: "date", optional: true, hint: "It comes up on Tasks." },
    { name: "body", label: "What was said", type: "note" },
    { name: "next", label: "What to do then", optional: true, hint: "For example Send the trial sample." },
  ],
  body: ({ kind, ...v }) => ({ ...v, on: on.kind, id: on.id, kind: ["in", "out", "missed"].includes(kind!) ? "call" : kind, direction: ["in", "out", "missed"].includes(kind!) ? kind : null }),
});
export const followUpForm = (on: On, owners: Row[], me: string): FormSpec => ({
  title: `Set a follow-up: ${on.name}`, action: "crm/follow-up", button: "Set", done: "Follow-up set",
  fields: [
    { name: "subject", label: "What to do", initial: "Call them" }, { name: "dueOn", label: "By", type: "date", initial: today() },
    { name: "ownerId", label: "Who", type: "select", options: people(owners), initial: ownerOr(owners, me) },
  ],
  body: (v) => ({ ...v, on: on.kind, id: on.id }),
});
export const finishForm = (t: Row): FormSpec => ({
  title: `Done: ${t.subject}`, action: "crm/finish-follow-up", button: "Done", done: "Follow-up done",
  fields: [{ name: "note", label: "What came of it", type: "note", optional: true }], body: (v) => ({ ...v, id: t.id }),
});

// ------------------------------------------------------------- one record

export const Back = ({ to, onClick }: { to: string; onClick: () => void }) => <div><Button small onClick={onClick}><ArrowLeft size={15} aria-hidden />{to}</Button></div>;

/** What is known about a record. Empty facts are left out. */
export function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 px-4 py-4 sm:grid-cols-2 lg:grid-cols-3">
      {items.filter(([, v]) => v !== null && v !== undefined && v !== "" && v !== false).map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-xs text-soft">{k}</dt><dd className="break-words whitespace-pre-line">{v}</dd></div>)}
    </dl>
  );
}

const ICON: Record<string, LucideIcon> = { note: StickyNote, meeting: Users, task: CalendarClock, change: Shuffle, call: PhoneCall, in: PhoneIncoming, out: PhoneOutgoing, missed: PhoneMissed };
const length = (s: number) => (s < 60 ? `${s} sec` : `${Math.floor(s / 60)} min ${s % 60 ? `${s % 60} sec` : ""}`.trim());
const CALL: Record<string, string> = { in: "Incoming call", out: "Outgoing call", missed: "Missed call" };

export function Entry({ a, about, onDone }: { a: Row; about?: ReactNode; onDone?: () => void }) {
  const Icon = ICON[a.direction ?? a.kind] ?? MessageSquareText;
  const title = a.subject ?? (a.kind === "call" ? CALL[a.direction] : a.kind === "meeting" ? "Meeting" : null);
  return (
    <li className="flex gap-3 px-4 py-3">
      <span className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-full ${a.is_open && a.days_over > 0 ? "bg-bad-soft text-bad" : a.direction === "missed" ? "bg-warn-soft text-warn" : "bg-brand-soft text-brand"}`}><Icon size={15} aria-hidden /></span>
      <div className="min-w-0 flex-1">
        {about && <p className="font-medium">{about}</p>}
        {title && <p className={about ? "" : "font-medium"}>{title}</p>}
        {a.body && <p className="break-words whitespace-pre-line">{a.body}</p>}
        {a.kind === "task" && a.outcome && <p className="text-soft">{a.outcome}</p>}
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-soft">
          {a.kind === "task" ? (a.is_open ? <>By {day(a.due_on)}{a.days_over > 0 && <Badge tone="bad">{a.days_over} days late</Badge>}</> : <>Done {time(a.done_at)}</>) : <When v={a.happened_at} />}
          <span>{a.by_name}</span>
          {a.kind === "call" && a.seconds > 0 && <span>{length(a.seconds)}</span>}
          {a.kind === "call" && a.outcome && <Badge>{a.outcome}</Badge>}
          {!about && a.deal && <span>Deal: {a.deal}</span>}
          {a.quote && <span>Quote: {a.quote}</span>}
        </p>
      </div>
      {a.is_open && onDone && isOurs(a) && <Button small className="self-start" onClick={onDone}><Check size={15} aria-hidden />Done</Button>}
    </li>
  );
}
/** A time, with its year when it is not this one. */
const When = ({ v }: { v: string }) => <span className="whitespace-nowrap">{v.slice(0, 4) === today().slice(0, 4) ? "" : `${v.slice(0, 4)} · `}{time(v)}</span>;

/** Everything that happened with one record, and the buttons to add to it. It loads again whenever the screen does. */
export function History({ on, props, people: owners = [], readOnly }: { on: On; props: ScreenProps; people?: Row[]; readOnly?: boolean }) {
  const { me } = useMe();
  const { data, open } = props;
  const [rows, setRows] = useState<Row[]>();
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    let gone = false;
    getList(`crm/timeline?on=${on.kind}&id=${on.id}`).then((r) => { if (!gone) { setRows(r); setFailed(undefined); } }, (e: Error) => { if (!gone) setFailed(e.message); });
    return () => { gone = true; };
  }, [on.kind, on.id, data]);
  const [shown, more] = useSome(rows ?? [], 30);
  return (
    <Panel title="History" action={!readOnly && <>
      <Button onClick={() => open(followUpForm(on, owners, me.id))}><CalendarClock size={16} aria-hidden />Set a follow-up</Button>
      <Button tone="main" onClick={() => open(logForm(on))}><PhoneCall size={16} aria-hidden />Log a call or note</Button>
    </>}>
      {failed && <p role="alert" className="px-4 py-3 text-bad">{failed}</p>}
      {rows?.length === 0 && <p className="px-4 py-10 text-center text-soft">Nothing yet.</p>}
      <ul className="divide-y divide-line">{shown.map((a) => <Entry key={a.id} a={a} onDone={() => open(finishForm(a))} />)}</ul>
      {more}
    </Panel>
  );
}
