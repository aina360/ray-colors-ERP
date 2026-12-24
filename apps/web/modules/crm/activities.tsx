"use client";
// Everything done with leads and customers: tasks to do, meetings held and calls made. Each is also in the history of
// the record it is about, and can be added there without choosing it.
import { Check, ClipboardCheck, PhoneCall, PhoneIncoming, PhoneMissed, PhoneOutgoing, Users } from "lucide-react";
import type { ReactNode } from "react";
import { day, type Row } from "../../shared/lib";
import { useStart, type Data, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, type Field, type FormSpec } from "../../shared/ui";
import { customers, finishForm, followUpForm, isOurs, length, logForm, today, When, Whose, type On } from "./common";
import { by, Card, Listing, Owner, type Column, type Group, type Lane, type View } from "./listing";

const place = (a: Row): [string, string] => (a.lead_id ? ["Leads", a.lead_id] : a.deal_id ? ["Deals", a.deal_id] : a.quote_id ? ["Quotes", a.quote_id] : a.party_id ? ["Accounts", a.party_id] : ["Contacts", a.contact_id]);
export const About = ({ a, go }: { a: Row; go: ScreenProps["go"] }) =>
  place(a)[1] ? <button type="button" className="text-left hover:text-brand hover:underline" onClick={() => go(...place(a))}>{[a.company, a.person, a.deal, a.quote].filter(Boolean).join(" · ")}</button> : <>{[a.company, a.person].filter(Boolean).join(" · ")}</>;

/** The same form as on a record, asking first which account or lead it is about. */
function chosen(data: Data, title: string, page: NonNullable<FormSpec["page"]>, form: (on: On) => FormSpec): FormSpec {
  const spec = form({ kind: "party", id: "", name: "" });
  const about: Field = {
    name: "about", label: "Account or lead", type: "select",
    options: [{ value: "", label: "Choose" }, ...customers(data.customers!).map((c) => ({ ...c, value: `party:${c.value}` })),
      ...data.leads!.filter((l) => isOurs(l) && !l.party_id && l.status !== "not_relevant").map((l) => ({ value: `lead:${l.id}`, label: [l.company, l.person, "lead"].filter(Boolean).join(" · ") }))],
  };
  return {
    ...spec, title, page, fields: [about, ...spec.fields],
    body: ({ about: on, ...v }, lines) => { const [kind, id] = on!.split(":"); return form({ kind: kind as On["kind"], id: id ?? "", name: "" }).body(v, lines); },
  };
}

// Those without a sign-in here are known by their name only.
const whose = (rows: Row[], me: string) => ({
  of: (a: Row) => (a.by_id ?? a.by_name) as string, name: (a: Row) => a.by_name as string, start: rows.some((a) => a.is_open && a.by_id === me) ? me : "all",
});
const SEARCH = { label: "Search by customer, person or words", in: ["subject", "body", "company", "person", "deal", "by_name"] };
const ABOUT: Group = { label: "About", of: (a) => (a.lead_id ? "Lead" : a.deal_id ? "Deal" : a.quote_id ? "Quote" : a.party_id ? "Account" : "Contact"), order: ["Lead", "Deal", "Quote", "Account", "Contact"] };
/** The day of a time, in India. */
export const dayOf = (v: string) => new Date(Date.parse(v) + 5.5 * 36e5).toISOString().slice(0, 10);
const ago = (v: string) => Math.round((Date.parse(today()) - Date.parse(dayOf(v))) / 864e5);
const TIMES = ["Today", "Last 7 days", "Last 30 days", "Earlier"];
const when = (a: Row) => { const n = ago(a.happened_at); return TIMES[n <= 0 ? 0 : n <= 7 ? 1 : n <= 30 ? 2 : 3]!; };
const WHEN: Group = { label: "When", of: when, order: TIMES };
const HAPPENED = [{ label: "Latest first" }, { label: "Oldest first", by: by("happened_at") }, { label: "Customer, A to Z", by: by("company") }];

// ------------------------------------------------------------------- tasks

const DUE: (View & { dot: string })[] = [
  { value: "late", label: "Late", dot: "bg-bad", is: (a) => a.is_open && a.days_over > 0 }, { value: "today", label: "Today", dot: "bg-sun", is: (a) => a.is_open && a.days_over === 0 },
  { value: "later", label: "Coming", dot: "bg-brand", is: (a) => a.is_open && (a.days_over === null || a.days_over < 0) }, { value: "done", label: "Done", dot: "bg-emerald-500", is: (a) => !a.is_open },
];
const lateBy = (n: number) => `${n} ${n === 1 ? "day" : "days"} late`;
const Due = ({ a }: { a: Row }) => (a.is_open
  ? <span className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="whitespace-nowrap">{day(a.due_on)}</span>{a.days_over > 0 ? <Badge tone="bad">{lateBy(a.days_over)}</Badge> : a.days_over === 0 && <Badge tone="warn">Today</Badge>}</span>
  : <span className="whitespace-nowrap">Done <When v={a.done_at} /></span>);
/** What is to be done now first: the longest late, then by date, and the last done at the end. */
const dueFirst = (a: Row, b: Row) => Number(b.is_open) - Number(a.is_open) || (a.is_open ? by("due_on")(a, b) : by("done_at", -1)(a, b));

export function useNewTask({ data, open }: ScreenProps, back: string) {
  const { me } = useMe();
  return () => open(chosen(data, "New task", { back, icon: ClipboardCheck }, (on) => ({ ...followUpForm(on, data["crm-people"]!, me.id), button: "Create task", done: "Task added" })));
}

export function Tasks(props: ScreenProps) {
  const { data, open, go } = props;
  const { me } = useMe();
  const add = useNewTask(props, "tasks");
  useStart({ task: add });
  const finish = (a: Row) => open(finishForm(a)), mayFinish = (a: Row) => a.is_open && isOurs(a);
  const DoneButton = ({ a }: { a: Row }) => (mayFinish(a) ? <Button small onClick={() => finish(a)}><Check size={15} aria-hidden />Done</Button> : null);
  const columns: Column[] = [
    { label: "Task", td: "min-w-56", cell: (a) => <><span className="font-medium">{a.subject}</span>{(a.body || a.outcome) && <span className="line-clamp-2 max-w-96 text-xs whitespace-pre-line text-soft">{[a.body, a.outcome].filter(Boolean).join("\n")}</span>}</> },
    { label: "About", td: "min-w-44", cell: (a, several) => <><About a={a} go={go} /><span className="block"><Whose r={a} several={several} /></span></> },
    { label: "Due", cell: (a) => <Due a={a} /> },
    ...(data.tasks!.some((a) => a.priority) ? [{ label: "Priority", cell: (a: Row) => (a.priority ? <Badge>{a.priority}</Badge> : <span className="text-soft">–</span>) }] : []),
    { label: "Assigned to", cell: (a) => <Owner name={a.by_name} /> },
    { label: "", td: "text-right", cell: (a) => <DoneButton a={a} /> },
  ];
  return (
    <Listing id="tasks" noun="tasks" rows={data.tasks!} search={SEARCH} columns={columns} whose={whose(data.tasks!, me.id)}
      tabs={[{ value: "open", label: "All open", is: (a) => a.is_open }, ...DUE]} groups={[...(data.tasks!.some((a) => a.priority) ? [{ label: "Priority", of: (a: Row) => a.priority, none: "Not set" }] : []), ABOUT]}
      orders={[{ label: "Late first, then by date", by: dueFirst }, { label: "Due date, latest first", by: by("due_on", -1) }, { label: "Task, A to Z", by: by("subject") }, { label: "Customer, A to Z", by: by("company") }]}
      board={{
        lanes: DUE.map((l): Lane => (l.value === "done" ? { ...l, drop: finish } : l)), moves: mayFinish,
        card: (a, several) => <Card title={<span className="font-medium">{a.subject}</span>} sub={<About a={a} go={go} />} text={a.is_open ? a.body : a.outcome} badges={<><Due a={a} />{a.priority && <Badge>{a.priority}</Badge>}<Whose r={a} several={several} /></>} owner={a.by_name} foot={<DoneButton a={a} />} />,
      }}
      add={{ label: "New task", onClick: add }} empty={{ icon: ClipboardCheck, title: "No tasks yet", text: "A task is something promised to a lead or a customer, by a date. It shows here until it is done." }} />
  );
}

// ------------------------------------------------------- meetings and calls

/** The form for a call or a meeting, with only the choices that fit it. */
const logOf = (kinds: string[]) => (on: On): FormSpec => {
  const spec = logForm(on), meeting = kinds[0] === "meeting";
  return {
    ...spec, fields: spec.fields.filter((f) => !meeting || !["kind", "outcome"].includes(f.name)).map((f) => (f.name === "kind" ? { ...f, options: f.options!.filter((o) => kinds.includes(o.value)) } : f)),
    body: (v, lines) => spec.body({ kind: kinds[0]!, ...v }, lines),
  };
};
const said = (a: Row): ReactNode => (a.body || a.subject ? <span className="line-clamp-3 max-w-[34rem] whitespace-pre-line">{[a.subject, a.body].filter(Boolean).join("\n")}</span> : <span className="text-soft">–</span>);

export function Meetings(props: ScreenProps) {
  const { data, go } = props;
  const { me } = useMe();
  const add = () => props.open(chosen(data, "New meeting", { back: "meetings", icon: Users }, logOf(["meeting"])));
  useStart({ meeting: add });
  const columns: Column[] = [
    { label: "With", td: "min-w-44 font-medium", cell: (a, several) => <><About a={a} go={go} /><span className="block"><Whose r={a} several={several} /></span></> },
    { label: "What was said", td: "min-w-64", cell: said }, { label: "When", cell: (a) => <When v={a.happened_at} /> }, { label: "By", cell: (a) => <Owner name={a.by_name} /> },
  ];
  return (
    <Listing id="meetings" noun="meetings" rows={data.meetings!} search={SEARCH} columns={columns} whose={whose(data.meetings!, me.id)} groups={[WHEN, ABOUT]} orders={HAPPENED}
      tabs={[{ value: "all", label: "Past meetings", is: () => true }, { value: "month", label: "Last 30 days", is: (a) => ago(a.happened_at) <= 30 }]}
      board={{ lanes: TIMES.map((t, i) => ({ value: t, label: t, dot: ["bg-sun", "bg-brand", "bg-ray-2", "bg-edge"][i]!, is: (a) => when(a) === t })), card: (a, several) => <Card title={<span className="font-medium"><About a={a} go={go} /></span>} text={[a.subject, a.body].filter(Boolean).join(". ")} badges={<><span className="text-xs text-soft"><When v={a.happened_at} /></span><Whose r={a} several={several} /></>} owner={a.by_name} /> }}
      add={{ label: "New meeting", onClick: add }} empty={{ icon: Users, title: "No meetings yet", text: "Write down a meeting or a visit after it was held, and what to do next." }} />
  );
}

const WAYS = [["out", "Outgoing", PhoneOutgoing, "bg-brand"], ["in", "Incoming", PhoneIncoming, "bg-emerald-500"], ["missed", "Missed", PhoneMissed, "bg-bad"]] as const;
export function Calls(props: ScreenProps) {
  const { data, go } = props;
  const { me } = useMe();
  const add = () => props.open(chosen(data, "New call", { back: "calls", icon: PhoneCall }, logOf(["out", "in", "missed"])));
  useStart({ call: add });
  const Way = ({ a }: { a: Row }) => {
    const [, label, Icon] = WAYS.find(([v]) => v === a.direction) ?? WAYS[0];
    return <span className={`inline-flex items-center gap-2 whitespace-nowrap ${a.direction === "missed" ? "text-bad" : ""}`}><Icon size={15} aria-hidden />{label}{a.seconds > 0 && <span className="text-xs text-soft">{length(a.seconds)}</span>}</span>;
  };
  const columns: Column[] = [
    { label: "With", td: "min-w-44 font-medium", cell: (a, several) => <><About a={a} go={go} /><span className="block"><Whose r={a} several={several} /></span></> },
    { label: "Call", cell: (a) => <Way a={a} /> }, { label: "What was said", td: "min-w-56", cell: said }, { label: "Result", cell: (a) => (a.outcome ? <Badge>{a.outcome}</Badge> : <span className="text-soft">–</span>) },
    { label: "When", cell: (a) => <When v={a.happened_at} /> }, { label: "By", cell: (a) => <Owner name={a.by_name} /> },
  ];
  const ways: Lane[] = WAYS.map(([value, label, , dot]) => ({ value, label, dot, is: (a) => a.direction === value }));
  return (
    <Listing id="calls" noun="calls" rows={data.calls!} search={SEARCH} columns={columns} whose={whose(data.calls!, me.id)} orders={[...HAPPENED, { label: "Longest first", by: by("seconds", -1, true) }]}
      tabs={[{ value: "all", label: "All", is: () => true }, ...ways]} groups={[WHEN, { label: "Result", of: (a) => a.outcome, none: "Not written" }, ABOUT]}
      board={{ lanes: ways, card: (a, several) => <Card title={<span className="font-medium"><About a={a} go={go} /></span>} text={[a.subject, a.body].filter(Boolean).join(". ")} badges={<><span className="text-xs text-soft"><When v={a.happened_at} /></span>{a.outcome && <Badge>{a.outcome}</Badge>}<Whose r={a} several={several} /></>} owner={a.by_name} foot={a.seconds > 0 && length(a.seconds)} /> }}
      add={{ label: "New call", onClick: add }} empty={{ icon: PhoneCall, title: "No calls yet", text: "Write down each call with what was said. It can set the next follow-up at the same time." }} />
  );
}
