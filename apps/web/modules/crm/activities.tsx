"use client";
// Everything done with leads and customers: tasks to do, meetings held and calls made. Each is also in the history of
// the record it is about, and can be added there without choosing it.
import { Plus } from "lucide-react";
import { useState } from "react";
import type { Row } from "../../shared/lib";
import { useStart, type Data, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Button, Panel, useFind, type Field, type FormSpec } from "../../shared/ui";
import { customers, Entry, finishForm, followUpForm, isOurs, logForm, Tabs, useBusiness, useSome, Whose, type On } from "./common";

const place = (a: Row): [string, string] => (a.lead_id ? ["Leads", a.lead_id] : a.deal_id ? ["Deals", a.deal_id] : a.quote_id ? ["Quotes", a.quote_id] : a.party_id ? ["Accounts", a.party_id] : ["Contacts", a.contact_id]);
const About = ({ a, go }: { a: Row; go: ScreenProps["go"] }) =>
  place(a)[1] ? <button type="button" className="text-left hover:text-brand hover:underline" onClick={() => go(...place(a))}>{[a.company, a.person, a.deal, a.quote].filter(Boolean).join(" · ")}</button> : <>{[a.company, a.person].filter(Boolean).join(" · ")}</>;

/** The same form as on a record, asking first which account or lead it is about. */
function chosen(data: Data, title: string, form: (on: On) => FormSpec): FormSpec {
  const spec = form({ kind: "party", id: "", name: "" });
  const about: Field = {
    name: "about", label: "Account or lead", type: "select",
    options: [{ value: "", label: "Choose" }, ...customers(data.customers!).map((c) => ({ ...c, value: `party:${c.value}` })),
      ...data.leads!.filter((l) => isOurs(l) && !l.party_id && l.status !== "not_relevant").map((l) => ({ value: `lead:${l.id}`, label: [l.company, l.person, "lead"].filter(Boolean).join(" · ") }))],
  };
  return {
    ...spec, title, fields: [about, ...spec.fields],
    body: ({ about: on, ...v }, lines) => { const [kind, id] = on!.split(":"); return form({ kind: kind as On["kind"], id: id ?? "", name: "" }).body(v, lines); },
  };
}

type View = { value: string; label: string; is: (a: Row) => boolean };
/** One kind of activity: its tabs, whose it is, a search and the list. */
function List({ rows: every, views, none, add, label, props }: { rows: Row[]; views: View[]; none: string; add: () => void; label: string; props: ScreenProps }) {
  const { me } = useMe();
  const { open, go } = props;
  const [all, businesses, several] = useBusiness(every);
  const [whose, setWhose] = useState(every.some((a) => a.is_open && a.by_id === me.id) ? me.id : "all");
  const [view, setView] = useState(views[0]!.value);
  // Those without a sign-in here are known by their name only.
  const who = (a: Row) => (a.by_id ?? a.by_name) as string;
  const by = [...new Map(every.map((a) => [who(a), a.by_name as string]))];
  const theirs = all.filter((a) => whose === "all" || who(a) === whose);
  const { is } = views.find((v) => v.value === view)!, seen = all.filter(is);
  const [found, find] = useFind(theirs.filter(is), ["subject", "body", "company", "person", "deal", "by_name"], "Find by name or words");
  const [rows, more] = useSome(found);
  return (
    <Panel note={<div className="grid gap-2">
      {businesses}
      <Tabs label="Show" value={view} set={setView} items={views.map((v) => ({ value: v.value, label: v.label, n: theirs.filter(v.is).length }))} />
      {by.length > 1 && <Tabs label="Whose" value={whose} set={setWhose} items={[{ value: "all", label: "Everyone", n: seen.length }, ...by.map(([value, name]) => ({ value, label: value === me.id ? "Mine" : name, n: seen.filter((a) => who(a) === value).length }))]} />}
    </div>} action={<>{find}<Button tone="main" onClick={add}><Plus size={16} aria-hidden />{label}</Button></>}>
      {rows.length === 0 && <p className="px-4 py-10 text-center text-soft">{all.length ? "Nothing matches." : none}</p>}
      <ul className="divide-y divide-line">{rows.map((a) => <Entry key={a.id} a={a} about={<span className="flex flex-wrap items-center gap-2"><About a={a} go={go} /><Whose r={a} several={several} /></span>} onDone={() => open(finishForm(a))} />)}</ul>
      {more}
    </Panel>
  );
}

export function Tasks(props: ScreenProps) {
  const { data, open } = props;
  const { me } = useMe();
  const add = () => open(chosen(data, "New task", (on) => ({ ...followUpForm(on, data["crm-people"]!, me.id), done: "Task added" })));
  useStart({ task: add });
  const views: View[] = [
    { value: "open", label: "Open", is: (a) => a.is_open }, { value: "late", label: "Late", is: (a) => a.is_open && a.days_over > 0 }, { value: "today", label: "Today", is: (a) => a.is_open && a.days_over === 0 },
    { value: "later", label: "Coming", is: (a) => a.is_open && (a.days_over === null || a.days_over < 0) }, { value: "done", label: "Done", is: (a) => !a.is_open },
  ];
  return <List rows={data.tasks!} views={views} none="No tasks yet." add={add} label="New task" props={props} />;
}

/** The form for a call or a meeting, with only the choices that fit it. */
const logOf = (kinds: string[]) => (on: On): FormSpec => {
  const spec = logForm(on);
  return { ...spec, fields: spec.fields.filter((f) => f.name !== "outcome" || kinds[0] !== "meeting").map((f) => (f.name === "kind" ? { ...f, options: f.options!.filter((o) => kinds.includes(o.value)) } : f)) };
};
export function Meetings(props: ScreenProps) {
  const add = () => props.open(chosen(props.data, "New meeting", logOf(["meeting"])));
  useStart({ meeting: add });
  return <List rows={props.data.meetings!} views={[{ value: "all", label: "All", is: () => true }]} none="No meetings yet." add={add} label="New meeting" props={props} />;
}
export function Calls(props: ScreenProps) {
  const add = () => props.open(chosen(props.data, "New call", logOf(["out", "in", "missed"])));
  useStart({ call: add });
  const views: View[] = [{ value: "all", label: "All", is: () => true }, ...[["out", "Outgoing"], ["in", "Incoming"], ["missed", "Missed"]].map(([value, label]) => ({ value: value!, label: label!, is: (a: Row) => a.direction === value }))];
  return <List rows={props.data.calls!} views={views} none="No calls yet." add={add} label="New call" props={props} />;
}
