"use client";
// The agents and partners who bring business, with the people there.
import { Contact, Network, UserPlus } from "lucide-react";
import type { Row } from "../../shared/lib";
import { useStart, type ScreenProps } from "../../shared/module-page";
import { Badge, Button, type FormSpec } from "../../shared/ui";
import { Mail, Phone, Whose } from "./common";
import { by, Listing, Owner } from "./listing";

const active = (on: boolean) => ({ name: "active", label: "Still working with us", type: "choice" as const, initial: String(on), options: [{ value: "true", label: "Yes" }, { value: "false", label: "No" }] });
const associateForm = (s?: Row): FormSpec => ({
  title: s ? `Change ${s.name}` : "New associate", page: { back: "associates", icon: Network }, action: "crm/save-associate", button: "Save", done: s ? "Associate saved" : "Associate added",
  fields: [
    { name: "name", label: "Company or person", initial: s?.name ?? "" }, { name: "country", label: "Country", optional: true, initial: s?.country ?? "" }, { name: "email", label: "Email", optional: true, initial: s?.email ?? "" },
    { name: "currency", label: "Deals in", type: "choice", initial: s?.currency ?? "INR", options: [{ value: "INR", label: "Rupees" }, { value: "USD", label: "US dollars" }] },
    { name: "notes", label: "Notes", type: "note", optional: true, initial: s?.notes ?? "" }, ...(s ? [active(s.is_active)] : []),
  ],
  body: (v) => ({ ...v, active: v.active !== "false", id: s?.id }),
});
const personForm = (s?: Row, c?: Row, all: Row[] = []): FormSpec => ({
  title: c ? `Change ${c.name}` : s ? `New person at ${s.name}` : "New contact person", page: { back: s ? "associates" : "contact persons", icon: Contact }, action: "crm/save-associate-contact", button: "Save", done: c ? "Person saved" : "Person added",
  fields: [
    // Two associates can have the same name, so whose they are is shown too.
    ...(s ? [] : [{ name: "associateId", label: "Associate", type: "select" as const, options: [{ value: "", label: "Choose" }, ...all.filter((a) => a.is_active).map((a) => ({ value: a.id as string, label: `${a.name} · ${a.owner}` }))] }]),
    { name: "name", label: "Name", initial: c?.name ?? "" }, { name: "mobile", label: "Mobile", optional: true, initial: c?.mobile ?? "" }, { name: "email", label: "Email", optional: true, initial: c?.email ?? "" },
    ...(c ? [{ ...active(c.is_active), label: "Still there" }] : []),
  ],
  body: (v) => ({ ...v, active: v.active !== "false", id: c?.id, associateId: s?.id ?? v.associateId }),
});

export function Associates({ data, open }: ScreenProps) {
  const add = () => open(associateForm());
  useStart({ associate: add });
  return (
    <Listing id="associates" noun="associates" rows={data.associates!.map((s) => ({ ...s, who: s.people.map((c: Row) => `${c.name} ${c.mobile ?? ""} ${c.email ?? ""}`).join(" ") }))} search={{ label: "Search associate or person", in: ["name", "country", "who", "owner"] }}
      tabs={[{ value: "all", label: "All", is: () => true }, { value: "active", label: "Working with us", is: (s) => s.is_active }, { value: "stopped", label: "Stopped", is: (s) => !s.is_active }]}
      groups={[{ label: "Country", of: (s) => s.country }, { label: "Owner", of: (s) => s.owner }]} orders={[{ label: "Name, A to Z", by: by("name") }, { label: "Newest first", by: by("created_at", -1) }]}
      columns={[
        { label: "Associate", td: "min-w-44 font-medium", cell: (s, several) => <>{s.name}{!s.is_active && <span className="ml-2"><Badge>Stopped</Badge></span>}<span className="block text-xs font-normal text-soft">{[s.country, s.email].filter(Boolean).join(" · ")}</span><Whose r={s} several={several} /></> },
        { label: "People", td: "min-w-64", cell: (s) => (s.people.length === 0 ? <span className="text-soft">–</span> : <ul className="grid gap-1.5">{s.people.map((c: Row) => (
          <li key={c.id} className={c.is_active ? "" : "text-soft"}><button type="button" className="font-medium hover:text-brand hover:underline" onClick={() => open(personForm(s, c))}>{c.name}</button>{!c.is_active && " (left)"}
            <span className="flex flex-wrap gap-x-3 text-xs text-soft"><Phone v={c.mobile} /><Mail v={c.email} /></span></li>
        ))}</ul>) },
        { label: "Deals in", cell: (s) => (s.currency === "USD" ? "US dollars" : "Rupees") }, { label: "Owner", cell: (s) => <Owner name={s.owner} /> },
        { label: "", cell: (s) => <div className="flex justify-end gap-2"><Button small onClick={() => open(personForm(s))}><UserPlus size={15} aria-hidden />Add a person</Button><Button small onClick={() => open(associateForm(s))}>Change</Button></div> },
      ]}
      add={{ label: "New associate", onClick: add }} empty={{ icon: Network, title: "No associates yet", text: "The agents and partners who bring business, with the people there." }} />
  );
}

/** Every person at every associate, one to a row. */
export function AssociatePeople({ data, open }: ScreenProps) {
  const all = data.associates!;
  const add = () => open(personForm(undefined, undefined, all));
  useStart({ person: add });
  return (
    <Listing id="associate-people" noun="people" rows={all.flatMap((s) => s.people.map((c: Row) => ({ ...c, associate: s.name, business: s.business, of: s }) as Row))} search={{ label: "Search person or associate", in: ["name", "associate", "mobile", "email"] }}
      groups={[{ label: "Associate", of: (c) => c.associate }]} orders={[{ label: "By associate" }, { label: "Name, A to Z", by: by("name") }]}
      columns={[
        { label: "Name", td: "font-medium", cell: (c) => <>{c.name}{!c.is_active && <span className="ml-2"><Badge>Left</Badge></span>}</> }, { label: "Associate", cell: (c, several) => <>{c.associate}<span className="block"><Whose r={c} several={several} /></span></> },
        { label: "Mobile", cell: (c) => <Phone v={c.mobile} /> }, { label: "Email", cell: (c) => <Mail v={c.email} /> }, { label: "", td: "text-right", cell: (c) => <Button small onClick={() => open(personForm(c.of, c))}>Change</Button> },
      ]}
      add={{ label: "New contact person", onClick: add }} empty={{ icon: Contact, title: "No contact persons yet", text: "The people at each associate, with their phone and email." }} />
  );
}
