"use client";
// Accounts are the parties of Sales, seen with their people, deals, quotes and full history. Contacts are the people there.
import { Building2, Contact as ContactIcon, Pencil, Plus } from "lucide-react";
import { day, rupees, time, type Row } from "../../shared/lib";
import { useStart, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, Panel, Table, type FormSpec } from "../../shared/ui";
import { partyForm } from "../sales/parties";
import { Back, customers, dealStage, extras, Facts, History, isOurs, Kept, Mail, Next, Phone, Whose } from "./common";
import { dealForm } from "./deals";
import { DocumentsOf } from "./documents";
import { by, Card, LATE, Listing, Name, Owner, Rows, type Column } from "./listing";
import { QuotesOf } from "./quotes";

const where = (p: Row) => [p.city, p.state, p.country !== "India" && p.country !== p.state && p.country].filter(Boolean).join(", ");
export function Accounts(props: ScreenProps) {
  const { data, record, open, go } = props;
  const all = data.customers!;
  const add = () => open({ ...partyForm(undefined, "Account"), page: { back: "accounts", icon: Building2 } });
  useStart({ account: add });
  const one = record && all.find((p) => p.id === record);
  if (one) return <Account p={one} props={props} />;
  return (
    <Listing id="accounts" noun="accounts" rows={all} search={{ label: "Search name, GSTIN or city", in: ["name", "gstin", "city", "state", "industry"] }}
      tabs={[{ value: "all", label: "All", is: () => true }, { value: "deals", label: "With open deals", is: (p) => p.open_deals > 0 }, { value: "quiet", label: "Not spoken to yet", is: (p) => !p.touches }]} chips={[LATE]}
      groups={[{ label: "State", of: (p) => p.state }, { label: "Industry", of: (p) => p.industry }, { label: "In use", of: (p) => (p.is_active ? "Yes" : "Switched off"), order: ["Yes"] }]}
      orders={[{ label: "Last spoken to first" }, { label: "Name, A to Z", by: by("name") }, { label: "Next follow-up, soonest", by: by("next_on") }, { label: "Most open deals", by: by("open_deals", -1, true) }]}
      columns={[
        { label: "Account", td: "min-w-52", cell: (p, several) => <><Name onClick={() => go("Accounts", p.id)}>{p.name}</Name><span className="block text-xs text-soft">{where(p)}</span><Whose r={p} several={several} /></> },
        { label: "GSTIN", td: "whitespace-nowrap", cell: (p) => p.gstin ?? "–" }, { label: "People", num: true, cell: (p) => p.contacts || "–" },
        { label: "Open deals", num: true, cell: (p) => <>{p.open_deals || "–"}{p.deals > 0 && <span className="block text-xs text-soft">of {p.deals}</span>}</> }, { label: "Calls, notes", num: true, cell: (p) => p.touches || "–" },
        { label: "Last", td: "whitespace-nowrap", cell: (p) => (p.last_at ? time(p.last_at) : "–") }, { label: "Next", cell: (p) => <Next on={p.next_on} /> },
      ]}
      board={{ card: (p, several) => <Card title={<Name onClick={() => go("Accounts", p.id)}>{p.name}</Name>} sub={where(p)} text={p.industry} badges={<>{p.open_deals > 0 && <Badge tone="good">{p.open_deals} open {p.open_deals === 1 ? "deal" : "deals"}</Badge>}{p.contacts > 0 && <Badge>{p.contacts} {p.contacts === 1 ? "person" : "people"}</Badge>}{!p.is_active && <Badge>Switched off</Badge>}{p.next_on && <span className="text-xs">Next <Next on={p.next_on} /></span>}<Whose r={p} several={several} /></>} /> }}
      add={{ label: "New account", onClick: add }} empty={{ icon: Building2, title: "No accounts yet", text: "An account is a customer, with their people, deals, quotes and full history." }} />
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
      <Panel title={p.name} note={!p.is_active || p.vip || !isOurs(p) ? <span className="flex gap-1.5"><Whose r={p} />{!p.is_active && <Badge>Switched off</Badge>}{p.vip && <Badge tone="warn">VIP · {p.vip}</Badge>}</span> : undefined} action={party && <Button onClick={() => open({ ...partyForm(party, "Account"), page: { back: "the account", icon: Building2 } })}><Pencil size={16} aria-hidden />Change</Button>}>
        <Facts items={[
          ["GSTIN", p.gstin], ["PAN", p.pan], ["Phone", p.phone && <Phone v={p.phone} />], ["Other numbers", p.other_phones], ["Address", [p.address, p.city, p.state, p.pincode, p.country].filter(Boolean).join(", ")],
          ["Ships to", p.ship_to], ["Industry", p.industry], ["Website", p.website], ["Notes", p.notes], ...extras(p),
        ]} />
        <Kept r={p} what="customer" />
      </Panel>
      <Panel title="People" action={isOurs(p) && <Button onClick={() => open(contactForm(data, undefined, p))}><Plus size={16} aria-hidden />New contact</Button>}><Rows rows={contacts} columns={contactColumns(props, false)} empty="No contacts." /></Panel>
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
  title: c ? `Change ${c.name}` : party ? `New contact at ${party.name}` : "New contact", page: { back: c ? "the contact" : party ? "the account" : "contacts", icon: ContactIcon }, action: "crm/save-contact", button: "Save", done: c ? "Contact saved" : "Contact added",
  fields: [
    ...(party ? [] : [{ name: "partyId", label: "Account", type: "select" as const, optional: !!c && !c.party_id, initial: c?.party_id ?? "", options: [{ value: "", label: c?.company ?? "Choose" }, ...customers(data.customers!)] }]),
    { name: "name", label: "Name", initial: c?.name ?? "" }, { name: "designation", label: "Designation", optional: true, initial: c?.designation ?? "" },
    { name: "mobile", label: "Mobile", optional: true, initial: c?.mobile ?? "" }, { name: "phone", label: "Phone", optional: true, initial: c?.phone ?? "" },
    { name: "email", label: "Email", optional: true, initial: c?.email ?? "" }, { name: "notes", label: "Notes", type: "note", optional: true, initial: c?.notes ?? "" },
    ...(c ? [{ name: "active", label: "Still there", type: "choice" as const, initial: String(c.is_active), options: [{ value: "true", label: "Yes" }, { value: "false", label: "No, has left" }] }] : []),
  ],
  body: (v) => ({ partyId: party?.id, ...v, active: v.active !== "false", id: c?.id }),
});

const contactColumns = (props: ScreenProps, company = true): Column[] => [
  { label: "Name", cell: (c) => <><Name onClick={() => props.go("Contacts", c.id)}>{c.name}</Name>{!c.is_active && <span className="ml-2"><Badge>Left</Badge></span>}<span className="block text-xs text-soft">{c.designation}</span></> },
  ...(company ? [{ label: "Account", cell: (c: Row, several: boolean) => <>{c.party_id ? <button type="button" className="text-left hover:text-brand hover:underline" onClick={() => props.go("Accounts", c.party_id)}>{c.company}</button> : c.company}<span className="block"><Whose r={c} several={several} /></span></> },
  ] : []),
  { label: "Phone", cell: (c) => <><Phone v={c.mobile ?? c.phone} />{c.other_phones && <span className="block text-xs text-soft">{c.other_phones}</span>}</> }, { label: "Email", cell: (c) => <Mail v={c.email} /> },
  ...(company ? [{ label: "Owner", cell: (c: Row) => <Owner name={c.owner} /> }] : []),
  { label: "", td: "text-right", cell: (c) => isOurs(c) && <Button small onClick={() => props.open(contactForm(props.data, c))}>Change</Button> },
];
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
  const { data, open, record, go } = props;
  const add = () => open(contactForm(data));
  useStart({ contact: add });
  const one = record && data.contacts!.find((c) => c.id === record);
  if (one) return <Contact c={one} props={props} />;
  return (
    <Listing id="contacts" noun="contacts" rows={data.contacts!} search={{ label: "Search person, account or phone", in: ["name", "company", "designation", "mobile", "phone", "email", "city"] }} columns={contactColumns(props)}
      tabs={[{ value: "all", label: "All", is: () => true }, { value: "there", label: "Still there", is: (c) => c.is_active }, { value: "left", label: "Left", is: (c) => !c.is_active }]}
      groups={[{ label: "Owner", of: (c) => c.owner }, { label: "Designation", of: (c) => c.designation }, { label: "State", of: (c) => c.state }]} orders={[{ label: "Name, A to Z" }, { label: "Account, A to Z", by: by("company") }, { label: "Newest first", by: by("created_at", -1) }]}
      board={{ card: (c, several) => <Card title={<Name onClick={() => go("Contacts", c.id)}>{c.name}</Name>} sub={[c.designation, c.company].filter(Boolean).join(" · ")} badges={<><Phone v={c.mobile ?? c.phone} /><Whose r={c} several={several} /></>} owner={c.owner} foot={<Mail v={c.email} />} /> }}
      add={{ label: "New contact", onClick: add }} empty={{ icon: ContactIcon, title: "No contacts yet", text: "The people at each account, with their phone and email." }} />
  );
}
