"use client";
import { Ban, Pencil, Plus, UserCheck } from "lucide-react";
import { useState } from "react";
import { day, type Row } from "../../shared/lib";
import { useStart, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, Panel, Table, useFind, type Field } from "../../shared/ui";
import { DocumentsOf } from "./documents";
import { Back, choices, customers, extras, Facts, History, isOurs, Kept, LEAD, leadStatus, Mail, Next, ownerOr, people, Phone, SOURCES, Tabs, useBusiness, useSome, Whose } from "./common";

const HEAT = { hot: "bad", warm: "warn", cold: "plain" } as const;
const Heat = ({ v }: { v: keyof typeof HEAT | null }) => (v ? <Badge tone={HEAT[v]}>{v}</Badge> : null);
/** The known list, plus the value a record already has. */
const withNow = (list: string[], now?: string | null) => choices(now && !list.includes(now) ? [...list, now] : list);

export function useLeadForm({ data, open }: ScreenProps) {
  const { me } = useMe();
  const campaigns = data.campaigns!.map((c) => c.name as string);
  // An exhibition that leads came from can be chosen before it is a campaign.
  const events = [...new Set(data.leads!.filter(isOurs).map((l) => l.event as string).filter((e) => e && !campaigns.some((c) => c.toLowerCase() === e.toLowerCase())))];
  return (l?: Row, campaign?: string) => {
    const from = campaigns.find((c) => c.toLowerCase() === l?.event?.toLowerCase()) ?? l?.event ?? campaign;
    const f = (name: string, label: string, initial?: string | null, more: Partial<Field> = {}): Field => ({ name, label, optional: true, initial: initial ?? "", ...more });
    open({
      title: l ? `Change ${l.company}` : "New lead", wide: true, extra: () => null, action: "crm/save-lead", button: "Save", done: l ? "Lead saved" : "Lead added",
      fields: [
        f("company", "Company", l?.company, { optional: false }), f("person", "Person", l?.person), f("designation", "Designation", l?.designation),
        f("mobile", "Mobile", l?.mobile), f("phone", "Phone", l?.phone), f("email", "Email", l?.email),
        f("source", "Came from", l?.source, { type: "select", options: withNow(SOURCES, l?.source) }), ...(campaigns.length + events.length ? [f("event", "Campaign or exhibition", from, { type: "select", options: choices([...campaigns, ...events], "None"), hint: "A new one is added on Sales → Campaigns." })] : []),
        f("category", "How likely", l?.category, { type: "select", options: [{ value: "", label: "Not known" }, { value: "hot", label: "Hot" }, { value: "warm", label: "Warm" }, { value: "cold", label: "Cold" }] }),
        f("application", "Application", l?.application), f("industry", "Industry", l?.industry), f("website", "Website", l?.website),
        f("address", "Address", l?.address), f("city", "City", l?.city), f("state", "State", l?.state),
        f("country", "Country", l ? l.country : "India"), f("pincode", "PIN code", l?.pincode), f("gstin", "GSTIN", l?.gstin),
        f("requirement", "What they need", l?.requirement, { type: "note" }),
        f("ownerId", "Whose lead", ownerOr(data["crm-people"]!, me.id, l?.owner_id), { type: "select", options: people(data["crm-people"]!) }),
      ],
      body: (v) => ({ ...v, id: l?.id }),
    });
  };
}

export function Leads(props: ScreenProps) {
  const { data, record, go } = props;
  const [status, setStatus] = useState("all");
  const [event, setEvent] = useState("");
  const all = data.leads!;
  const [mine, businesses, several] = useBusiness(all);
  const inEvent = mine.filter((l) => !event || l.event === event);
  const [found, find] = useFind(inEvent.filter((l) => status === "all" || l.status === status), ["company", "person", "mobile", "phone", "email", "city", "state", "country", "requirement", "application", "handled_by"], "Find company, person, phone or city");
  const [rows, more] = useSome(found);
  const form = useLeadForm(props);
  useStart({ lead: () => form() });
  const one = record && all.find((l) => l.id === record);
  if (one) return <Lead l={one} props={props} form={form} />;
  const events = [...new Set(mine.map((l) => l.event as string).filter(Boolean))];
  return (
    <Panel note={<div className="grid gap-2">{businesses}<Tabs label="Status" value={status} set={setStatus} items={[{ value: "all", label: "All", n: inEvent.length }, ...Object.entries(LEAD).map(([value, s]) => ({ value, label: s.label, n: inEvent.filter((l) => l.status === value).length }))]} /></div>}
      action={<>
        {find}
        {events.map((e) => <Button key={e} aria-pressed={event === e} className={event === e ? "border-brand! text-brand" : ""} onClick={() => setEvent(event === e ? "" : e)}>{e}</Button>)}
        <Button tone="main" onClick={() => form()}><Plus size={16} aria-hidden />New lead</Button>
      </>}>
      <Table head={["Company", "Contact", "What they need", "Status", { n: "Calls, notes" }, "Next", "Owner"]} empty={all.length ? "Nothing matches." : "No leads yet."}>
        {rows.map((l) => (
          <tr key={l.id}>
            <td className="min-w-44"><button type="button" className="text-left font-medium hover:text-brand hover:underline" onClick={() => go("Leads", l.id)}>{l.company}</button>
              <span className="block text-xs text-soft">{[l.city, l.state, l.country !== "India" && l.country].filter(Boolean).join(", ")}</span></td>
            <td className="min-w-40">{l.person}<span className="block text-xs text-soft">{l.designation}</span><span className="block text-xs text-soft"><Phone v={l.mobile ?? l.phone} /></span></td>
            <td className="max-w-80 min-w-48"><span className="line-clamp-2">{l.requirement}</span>{l.event && <span className="block text-xs text-soft">{l.event}</span>}</td>
            <td><span className="flex flex-wrap gap-1"><Badge tone={leadStatus(l).tone}>{leadStatus(l).label}</Badge><Heat v={l.category} /><Whose r={l} several={several} /></span></td>
            <td className="num">{l.touches || "–"}</td>
            <td><Next on={l.next_on} /></td>
            <td className="whitespace-nowrap">{l.owner}</td>
          </tr>
        ))}
      </Table>
      {more}
    </Panel>
  );
}

function Lead({ l, props, form }: { l: Row; props: ScreenProps; form: (l: Row) => void }) {
  const { data, open, go } = props;
  const customer = () => open({
    title: `Make ${l.company} a customer`, about: "They become a party in Sales, with this person as the contact. The lead keeps its history.",
    action: "crm/make-customer", button: "Make a customer", done: `${l.company} is a customer now`,
    fields: [
      { name: "partyId", label: "Customer", type: "select", optional: true, options: [{ value: "", label: `New: ${l.company}` }, ...customers(data.customers!)], hint: "Choose an existing one if they already buy from you." },
      { name: "state", label: "State", initial: l.state ?? "", optional: true, hint: "Needed for a new customer." },
      { name: "dealTitle", label: "Start a deal for", optional: true, initial: l.requirement?.slice(0, 120) ?? "", hint: "What they need. Leave empty for no deal." },
    ],
    body: (v) => ({ ...v, id: l.id }),
  });
  const move = (status: string, title: string, button: string) => open({ title: `${title}: ${l.company}`, action: "crm/lead-status", button, done: "Lead saved", fields: [{ name: "note", label: "Why", type: "note", optional: true }], body: (v) => ({ ...v, id: l.id, status }) });
  return (
    <>
      <Back to="All leads" onClick={() => go("Leads")} />
      <Panel title={l.company} note={<span className="flex flex-wrap gap-1.5"><Badge tone={leadStatus(l).tone}>{leadStatus(l).label}</Badge><Heat v={l.category} /><Whose r={l} />{l.vip && <Badge tone="warn">VIP · {l.vip}</Badge>}{l.priority && <Badge>{l.priority}</Badge>}</span>}
        action={<>
          {isOurs(l) && !l.party_id && (l.status === "not_relevant" ? <Button onClick={() => move("contacted", "Bring back", "Bring back")}>Bring back</Button> : <Button onClick={() => move("not_relevant", "Not relevant", "Mark not relevant")}><Ban size={16} aria-hidden />Not relevant</Button>)}
          {isOurs(l) && <Button onClick={() => form(l)}><Pencil size={16} aria-hidden />Change</Button>}
          {isOurs(l) && !l.party_id && <Button tone="main" onClick={customer}><UserCheck size={16} aria-hidden />Make a customer</Button>}
          {l.party_id && <Button onClick={() => go("Accounts", l.party_id)}>Open the account</Button>}
        </>}>
        <Facts items={[
          ["Person", [l.person, l.designation].filter(Boolean).join(", ")], ["Mobile", <Phone key="m" v={l.mobile} />], ["Phone", l.phone && <Phone v={l.phone} />], ["Other numbers", l.other_phones],
          ["Email", l.email && <Mail v={l.email} />], ["Company email", l.email_2 && <Mail v={l.email_2} />], ["Website", l.website],
          ["Address", [l.address, l.city, l.state, l.pincode, l.country].filter(Boolean).join(", ")], ["What they need", l.requirement], ["Application", l.application], ["Industry", l.industry],
          ["GSTIN", l.gstin], ["PAN", l.pan], ["Came from", [l.source, l.event].filter(Boolean).join(", ")], ["Handled by", l.handled_by], ["Owner", l.owner], ["Added", day(l.created_at.slice(0, 10))],
          ["Status in Zoho", l.status_name !== leadStatus(l).label && l.status_name], ...extras(l),
        ].filter(([k]) => k !== "Mobile" || l.mobile) as [string, React.ReactNode][]} />
        <Kept r={l} what="lead" />
      </Panel>
      <DocumentsOf on={{ kind: "lead", id: l.id, name: l.company }} rows={data.documents!.filter((d) => d.lead_id === l.id)} props={props} />
      <History on={{ kind: "lead", id: l.id, name: l.company }} props={props} people={data["crm-people"]!} readOnly={!isOurs(l)} />
    </>
  );
}
