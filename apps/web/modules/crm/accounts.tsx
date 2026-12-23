"use client";
// Accounts are the parties of Sales, seen with their people, deals, quotes and full history. Contacts are the people there.
import { Pencil, Plus } from "lucide-react";
import { day, rupees, time, type Row } from "../../shared/lib";
import { useStart, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, Panel, Table, useFind, type FormSpec } from "../../shared/ui";
import { partyForm } from "../sales/parties";
import { Back, customers, dealStage, extras, Facts, History, isOurs, Kept, Mail, Next, Phone, useBusiness, useSome, Whose } from "./common";
import { dealForm } from "./deals";
import { DocumentsOf } from "./documents";
import { QuotesOf } from "./quotes";

export function Accounts(props: ScreenProps) {
  const { data, record, open, go } = props;
  const all = data.customers!;
  const [mine, businesses, several] = useBusiness(all);
  const [found, find] = useFind(mine, ["name", "gstin", "city", "state", "industry"], "Find an account");
  const add = () => open(partyForm(undefined, "Account"));
  useStart({ account: add });
  const [rows, more] = useSome(found);
  const one = record && all.find((p) => p.id === record);
  if (one) return <Account p={one} props={props} />;
  return (
    <Panel note={<div className="grid gap-2">{businesses}<span>{found.length} accounts, the last spoken to first</span></div>} action={<>{find}<Button tone="main" onClick={add}><Plus size={16} aria-hidden />New account</Button></>}>
      <Table head={["Account", "GSTIN", { n: "People" }, { n: "Open deals" }, { n: "Calls, notes" }, "Last", "Next"]} empty={all.length ? "Nothing matches." : "No accounts yet."}>
        {rows.map((p) => (
          <tr key={p.id} className={p.is_active ? "" : "text-soft"}>
            <td className="min-w-52"><button type="button" className="text-left font-medium hover:text-brand hover:underline" onClick={() => go("Accounts", p.id)}>{p.name}</button>
              <span className="block text-xs text-soft">{[p.city, p.state, p.country !== "India" && p.country !== p.state && p.country].filter(Boolean).join(", ")}</span><Whose r={p} several={several} /></td>
            <td className="whitespace-nowrap">{p.gstin ?? "–"}</td>
            <td className="num">{p.contacts || "–"}</td>
            <td className="num">{p.open_deals || "–"}{p.deals > 0 && <span className="block text-xs text-soft">of {p.deals}</span>}</td>
            <td className="num">{p.touches || "–"}</td>
            <td className="whitespace-nowrap">{p.last_at ? time(p.last_at) : "–"}</td>
            <td><Next on={p.next_on} /></td>
          </tr>
        ))}
      </Table>
      {more}
    </Panel>
  );
}

function Account({ p, props }: { p: Row; props: ScreenProps }) {
  const { me } = useMe();
  const { data, open, go } = props;
  const party = data["all-parties"]!.find((x) => x.id === p.id);
  const contacts = data.contacts!.filter((c) => c.party_id === p.id), deals = data.deals!.filter((d) => d.party_id === p.id);
  return (
    <>
      <Back to="All accounts" onClick={() => go("Accounts")} />
      <Panel title={p.name} note={!p.is_active || p.vip || !isOurs(p) ? <span className="flex gap-1.5"><Whose r={p} />{!p.is_active && <Badge>Switched off</Badge>}{p.vip && <Badge tone="warn">VIP · {p.vip}</Badge>}</span> : undefined} action={party && <Button onClick={() => open(partyForm(party, "Account"))}><Pencil size={16} aria-hidden />Change</Button>}>
        <Facts items={[
          ["GSTIN", p.gstin], ["PAN", p.pan], ["Phone", p.phone && <Phone v={p.phone} />], ["Other numbers", p.other_phones], ["Address", [p.address, p.city, p.state, p.pincode, p.country].filter(Boolean).join(", ")],
          ["Ships to", p.ship_to], ["Industry", p.industry], ["Website", p.website], ["Notes", p.notes], ...extras(p),
        ]} />
        <Kept r={p} what="customer" />
      </Panel>
      <Panel title="People" action={isOurs(p) && <Button onClick={() => open(contactForm(data, undefined, p))}><Plus size={16} aria-hidden />New contact</Button>}><ContactTable rows={contacts} props={props} /></Panel>
      <Panel title="Deals" action={isOurs(p) && <Button onClick={() => open(dealForm(data, me.id, undefined, p))}><Plus size={16} aria-hidden />New deal</Button>}>
        <Table head={["Requirement", "Stage", { n: "Worth" }, "Expected by", "Owner"]} empty="No deals yet.">
          {deals.map((d) => (
            <tr key={d.id}>
              <td><button type="button" className="text-left font-medium hover:text-brand hover:underline" onClick={() => go("Deals", d.id)}>{d.title}</button></td>
              <td><Badge tone={dealStage(d).tone}>{dealStage(d).label}</Badge></td><td className="num">{d.amount ? rupees(d.amount) : "–"}</td><td className="whitespace-nowrap">{day(d.closes_on)}</td><td className="whitespace-nowrap">{d.owner}</td>
            </tr>
          ))}
        </Table>
      </Panel>
      <QuotesOf rows={data.quotes!.filter((q) => q.party_id === p.id)} start={{ party: p }} props={props} />
      <DocumentsOf on={{ kind: "party", id: p.id, name: p.name }} rows={data.documents!.filter((d) => d.account_id === p.id)} props={props} />
      <History on={{ kind: "party", id: p.id, name: p.name }} props={props} people={data["crm-people"]!} readOnly={!isOurs(p)} />
    </>
  );
}

// ---------------------------------------------------------------- contacts

const contactForm = (data: ScreenProps["data"], c?: Row, party?: Row): FormSpec => ({
  title: c ? `Change ${c.name}` : party ? `New contact at ${party.name}` : "New contact", action: "crm/save-contact", button: "Save", done: c ? "Contact saved" : "Contact added",
  fields: [
    ...(party ? [] : [{ name: "partyId", label: "Account", type: "select" as const, optional: !!c && !c.party_id, initial: c?.party_id ?? "", options: [{ value: "", label: c?.company ?? "Choose" }, ...customers(data.customers!)] }]),
    { name: "name", label: "Name", initial: c?.name ?? "" }, { name: "designation", label: "Designation", optional: true, initial: c?.designation ?? "" },
    { name: "mobile", label: "Mobile", optional: true, initial: c?.mobile ?? "" }, { name: "phone", label: "Phone", optional: true, initial: c?.phone ?? "" },
    { name: "email", label: "Email", optional: true, initial: c?.email ?? "" }, { name: "notes", label: "Notes", type: "note", optional: true, initial: c?.notes ?? "" },
    ...(c ? [{ name: "active", label: "Still there", type: "select" as const, initial: String(c.is_active), options: [{ value: "true", label: "Yes" }, { value: "false", label: "No, has left" }] }] : []),
  ],
  body: (v) => ({ partyId: party?.id, ...v, active: v.active !== "false", id: c?.id }),
});

function ContactTable({ rows, props, company }: { rows: Row[]; props: ScreenProps; company?: boolean }) {
  return (
    <Table head={["Name", ...(company ? ["Account"] : []), "Phone", "Email", ""]} empty="No contacts.">
      {rows.map((c) => (
        <tr key={c.id} className={c.is_active ? "" : "text-soft"}>
          <td className="font-medium"><button type="button" className="text-left hover:text-brand hover:underline" onClick={() => props.go("Contacts", c.id)}>{c.name}</button>{!c.is_active && <span className="ml-2"><Badge>Left</Badge></span>}<span className="block text-xs font-normal text-soft">{c.designation}</span></td>
          {company && <td>{c.party_id ? <button type="button" className="text-left hover:text-brand hover:underline" onClick={() => props.go("Accounts", c.party_id)}>{c.company}</button> : c.company}</td>}
          <td><Phone v={c.mobile ?? c.phone} />{c.other_phones && <span className="block text-xs text-soft">{c.other_phones}</span>}</td>
          <td><Mail v={c.email} /></td>
          <td className="text-right">{isOurs(c) ? <Button small onClick={() => props.open(contactForm(props.data, c))}>Change</Button> : <Whose r={c} />}</td>
        </tr>
      ))}
    </Table>
  );
}
function Contact({ c, props }: { c: Row; props: ScreenProps }) {
  const { data, open, go } = props;
  return (
    <>
      <Back to="All contacts" onClick={() => go("Contacts")} />
      <Panel title={c.name} note={<span className="flex gap-1.5"><Whose r={c} />{!c.is_active && <Badge>Left</Badge>}</span>} action={<>
        {c.party_id && <Button onClick={() => go("Accounts", c.party_id)}>Open the account</Button>}
        {isOurs(c) && <Button onClick={() => open(contactForm(data, c))}><Pencil size={16} aria-hidden />Change</Button>}
      </>}>
        <Facts items={[
          ["Account", c.company], ["Designation", c.designation], ["Mobile", c.mobile && <Phone v={c.mobile} />], ["Phone", c.phone && <Phone v={c.phone} />], ["Other numbers", c.other_phones], ["Email", c.email && <Mail v={c.email} />], ["Second email", c.email_2 && <Mail v={c.email_2} />],
          ["Market", c.market], ["Segment", c.segment], ["Address", [c.address, c.city, c.state, c.pincode, c.country].filter(Boolean).join(", ")], ["Notes", c.notes], ["Owner", c.owner], ["Added", day(c.created_at.slice(0, 10))], ...extras(c),
        ]} />
        <Kept r={c} what="contact" />
      </Panel>
      <History on={{ kind: "contact", id: c.id, name: c.name }} props={props} people={data["crm-people"]!} readOnly={!isOurs(c)} />
    </>
  );
}

export function Contacts(props: ScreenProps) {
  const { data, open, record } = props;
  const [mine, businesses] = useBusiness(data.contacts!);
  const [found, find] = useFind(mine, ["name", "company", "designation", "mobile", "phone", "email", "city"], "Find a person, account or phone");
  const [rows, more] = useSome(found);
  const add = () => open(contactForm(data));
  useStart({ contact: add });
  const one = record && data.contacts!.find((c) => c.id === record);
  if (one) return <Contact c={one} props={props} />;
  return <Panel note={businesses || `${found.length} contacts`} action={<>{find}<Button tone="main" onClick={add}><Plus size={16} aria-hidden />New contact</Button></>}><ContactTable rows={rows} props={props} company />{more}</Panel>;
}
