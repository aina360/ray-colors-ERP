"use client";
// The agents and partners who bring business, with the people there.
import { Plus, UserPlus } from "lucide-react";
import type { Row } from "../../shared/lib";
import { useStart, type ScreenProps } from "../../shared/module-page";
import { Badge, Button, Panel, Table, useFind, type FormSpec } from "../../shared/ui";
import { Mail, Phone, useBusiness, useSome } from "./common";

const active = (on: boolean) => ({ name: "active", label: "Still working with us", type: "select" as const, initial: String(on), options: [{ value: "true", label: "Yes" }, { value: "false", label: "No" }] });
const associateForm = (s?: Row): FormSpec => ({
  title: s ? `Change ${s.name}` : "New associate", action: "crm/save-associate", button: "Save", done: s ? "Associate saved" : "Associate added",
  fields: [
    { name: "name", label: "Company or person", initial: s?.name ?? "" }, { name: "country", label: "Country", optional: true, initial: s?.country ?? "" }, { name: "email", label: "Email", optional: true, initial: s?.email ?? "" },
    { name: "currency", label: "Deals in", type: "select", initial: s?.currency ?? "INR", options: [{ value: "INR", label: "Rupees" }, { value: "USD", label: "US dollars" }] },
    { name: "notes", label: "Notes", type: "note", optional: true, initial: s?.notes ?? "" }, ...(s ? [active(s.is_active)] : []),
  ],
  body: (v) => ({ ...v, active: v.active !== "false", id: s?.id }),
});
const personForm = (s?: Row, c?: Row, all: Row[] = []): FormSpec => ({
  title: c ? `Change ${c.name}` : s ? `New person at ${s.name}` : "New contact person", action: "crm/save-associate-contact", button: "Save", done: c ? "Person saved" : "Person added",
  fields: [
    // Two associates can have the same name, so whose they are is shown too.
    ...(s ? [] : [{ name: "associateId", label: "Associate", type: "select" as const, options: [{ value: "", label: "Choose" }, ...all.filter((a) => a.is_active).map((a) => ({ value: a.id as string, label: `${a.name} · ${a.owner}` }))] }]),
    { name: "name", label: "Name", initial: c?.name ?? "" }, { name: "mobile", label: "Mobile", optional: true, initial: c?.mobile ?? "" }, { name: "email", label: "Email", optional: true, initial: c?.email ?? "" },
    ...(c ? [{ ...active(c.is_active), label: "Still there" }] : []),
  ],
  body: (v) => ({ ...v, active: v.active !== "false", id: c?.id, associateId: s?.id ?? v.associateId }),
});

export function Associates({ data, open }: ScreenProps) {
  const [mine, businesses, several] = useBusiness(data.associates!);
  const [found, find] = useFind(mine.map((s) => ({ ...s, who: s.people.map((c: Row) => `${c.name} ${c.mobile ?? ""} ${c.email ?? ""}`).join(" ") }) as Row), ["name", "country", "who", "owner"], "Find an associate or person");
  const [rows, more] = useSome(found);
  const add = () => open(associateForm());
  useStart({ associate: add });
  return (
    <Panel note={businesses || `${found.length} associates`} action={<>{find}<Button tone="main" onClick={add}><Plus size={16} aria-hidden />New associate</Button></>}>
      <Table head={["Associate", "People", "Deals in", "Owner", ""]} empty={data.associates!.length ? "Nothing matches." : "No associates yet."}>
        {rows.map((s) => (
          <tr key={s.id} className={s.is_active ? "" : "text-soft"}>
            <td className="min-w-44 font-medium">{s.name}{!s.is_active && <span className="ml-2"><Badge>Stopped</Badge></span>}<span className="block text-xs font-normal text-soft">{[several && s.business, s.country, s.email].filter(Boolean).join(" · ")}</span></td>
            <td className="min-w-64">{s.people.length === 0 ? <span className="text-soft">–</span> : <ul className="grid gap-1.5">{s.people.map((c: Row) => (
              <li key={c.id} className={c.is_active ? "" : "text-soft"}><button type="button" className="font-medium hover:text-brand hover:underline" onClick={() => open(personForm(s, c))}>{c.name}</button>{!c.is_active && " (left)"}
                <span className="flex flex-wrap gap-x-3 text-xs text-soft"><Phone v={c.mobile} /><Mail v={c.email} /></span></li>
            ))}</ul>}</td>
            <td>{s.currency === "USD" ? "US dollars" : "Rupees"}</td>
            <td className="whitespace-nowrap">{s.owner}</td>
            <td><div className="flex justify-end gap-2"><Button small onClick={() => open(personForm(s))}><UserPlus size={15} aria-hidden />Add a person</Button><Button small onClick={() => open(associateForm(s))}>Change</Button></div></td>
          </tr>
        ))}
      </Table>
      {more}
    </Panel>
  );
}

/** Every person at every associate, one to a row. */
export function AssociatePeople({ data, open }: ScreenProps) {
  const all = data.associates!;
  const [mine, businesses, several] = useBusiness(all);
  const [found, find] = useFind(mine.flatMap((s) => s.people.map((c: Row) => ({ ...c, associate: s.name, of: s }) as Row)), ["name", "associate", "mobile", "email"], "Find a person or associate");
  const [rows, more] = useSome(found);
  const add = () => open(personForm(undefined, undefined, all));
  useStart({ person: add });
  return (
    <Panel note={businesses || `${found.length} people`} action={<>{find}<Button tone="main" onClick={add}><Plus size={16} aria-hidden />New contact person</Button></>}>
      <Table head={["Name", "Associate", "Mobile", "Email", ""]} empty={found.length || !all.length ? "No contact persons yet." : "Nothing matches."}>
        {rows.map((c) => (
          <tr key={c.id} className={c.is_active ? "" : "text-soft"}>
            <td className="font-medium">{c.name}{!c.is_active && <span className="ml-2"><Badge>Left</Badge></span>}</td>
            <td>{c.associate}{several && <span className="block text-xs text-soft">{c.of.business}</span>}</td>
            <td><Phone v={c.mobile} /></td><td><Mail v={c.email} /></td>
            <td className="text-right"><Button small onClick={() => open(personForm(c.of, c))}>Change</Button></td>
          </tr>
        ))}
      </Table>
      {more}
    </Panel>
  );
}
