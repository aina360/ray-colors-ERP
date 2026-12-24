"use client";
import { Ban, Pencil, Target, UserCheck } from "lucide-react";
import { day, type Row } from "../../shared/lib";
import { useStart, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, Panel, type Field, type FormSpec } from "../../shared/ui";
import { DocumentsOf } from "./documents";
import { by, Card, LATE, Listing, Name, Owner, type Lane } from "./listing";
import { Back, choices, customers, extras, Facts, History, isOurs, Kept, LEAD, leadStatus, Mail, Next, ownerOr, people, Phone, SOURCES, Whose } from "./common";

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
      title: l ? `Change ${l.company}` : "New lead", page: { back: l ? "the lead" : campaign ? "the campaign" : "leads", icon: Target }, full: !!l, action: "crm/save-lead", button: "Save", done: l ? "Lead saved" : "Lead added",
      fields: [
        f("company", "Company", l?.company, { optional: false }), f("person", "Person", l?.person),
        f("mobile", "Mobile", l?.mobile), f("email", "Email", l?.email),
        f("source", "Came from", l?.source, { type: "select", options: withNow(SOURCES, l?.source) }), ...(campaigns.length + events.length ? [f("event", "Campaign or exhibition", from, { type: "select", options: choices([...campaigns, ...events], "None"), hint: "A new one is added on Sales → Campaigns." })] : []),
        f("category", "How likely", l?.category, { type: "choice", options: [{ value: "", label: "Not known" }, { value: "hot", label: "Hot" }, { value: "warm", label: "Warm" }, { value: "cold", label: "Cold" }] }),
        f("city", "City", l?.city), f("state", "State", l?.state),
        f("ownerId", "Whose lead", ownerOr(data["crm-people"]!, me.id, l?.owner_id), { type: "select", options: people(data["crm-people"]!) }),
        f("requirement", "What they need", l?.requirement, { type: "note" }),
        ...[f("designation", "Designation", l?.designation), f("phone", "Phone", l?.phone), f("application", "Application", l?.application), f("industry", "Industry", l?.industry), f("website", "Website", l?.website),
          f("address", "Address", l?.address), f("pincode", "PIN code", l?.pincode), f("country", "Country", l ? l.country : "India"), f("gstin", "GSTIN", l?.gstin)].map((x) => ({ ...x, more: true })),
      ],
      body: (v) => ({ ...v, id: l?.id }),
    });
  };
}

/** Turns a lead into a customer, with its contact and, if wanted, a deal. */
const customerForm = (l: Row, data: ScreenProps["data"]): FormSpec => ({
  title: `Make ${l.company} a customer`, about: "They become a party in Sales, with this person as the contact. The lead keeps its history.",
  action: "crm/make-customer", button: "Make a customer", done: `${l.company} is a customer now`,
  fields: [
    { name: "partyId", label: "Customer", type: "select", optional: true, options: [{ value: "", label: `New: ${l.company}` }, ...customers(data.customers!)], hint: "Choose an existing one if they already buy from you." },
    { name: "state", label: "State", initial: l.state ?? "", optional: true, hint: "Needed for a new customer." },
    { name: "dealTitle", label: "Start a deal for", optional: true, initial: l.requirement?.slice(0, 120) ?? "", hint: "What they need. Leave empty for no deal." },
  ],
  body: (v) => ({ ...v, id: l.id }),
});
const statusForm = (l: Row, status: string, title: string, button: string): FormSpec =>
  ({ title: `${title}: ${l.company}`, action: "crm/lead-status", button, done: "Lead saved", fields: [{ name: "note", label: "Why", type: "note", optional: true }], body: (v) => ({ ...v, id: l.id, status }) });
const DOTS: Record<string, string> = { new: "bg-sky-500", contacted: "bg-sun", won: "bg-emerald-500", not_relevant: "bg-edge" };
const where = (l: Row) => [l.city, l.state, l.country !== "India" && l.country].filter(Boolean).join(", ");

export function Leads(props: ScreenProps) {
  const { data, record, open, go } = props;
  const { me } = useMe();
  const all = data.leads!;
  const form = useLeadForm(props);
  useStart({ lead: () => form() });
  const one = record && all.find((l) => l.id === record);
  if (one) return <Lead l={one} props={props} form={form} />;
  const status = Object.entries(LEAD).map(([value, s]) => ({ value, label: s.label, is: (l: Row) => l.status === value }));
  const Is = ({ l, several }: { l: Row; several: boolean }) => <><Badge tone={leadStatus(l).tone}>{leadStatus(l).label}</Badge><Heat v={l.category} /><Whose r={l} several={several} /></>;
  const lanes: Lane[] = status.map((s) => ({ ...s, dot: DOTS[s.value]!, drop: (l) => open(s.value === "won" ? customerForm(l, data) : statusForm(l, s.value, s.label, `Move to ${s.label}`)) }));
  return (
    <Listing id="leads" noun="leads" rows={all} search={{ label: "Search company, person, phone or city", in: ["company", "person", "mobile", "phone", "email", "city", "state", "country", "requirement", "application", "handled_by"] }}
      tabs={[{ value: "all", label: "All", is: () => true }, ...status]} chips={[{ label: "My leads", is: (l) => l.owner_id === me.id }, LATE]}
      groups={[{ label: "Source", of: (l) => l.source, pill: true }, { label: "Campaign", of: (l) => l.event, none: "None", pill: true },
        { label: "How likely", of: (l) => l.category && l.category[0].toUpperCase() + l.category.slice(1), order: ["Hot", "Warm", "Cold"] }, { label: "Owner", of: (l) => l.owner }, { label: "State", of: (l) => l.state }, { label: "Application", of: (l) => l.application }]}
      orders={[{ label: "Newest first" }, { label: "Oldest first", by: by("created_at") }, { label: "Next follow-up, soonest", by: by("next_on") }, { label: "Most calls and notes", by: by("touches", -1, true) }, { label: "Company, A to Z", by: by("company") }]}
      columns={[
        { label: "Company", td: "min-w-44", cell: (l) => <><Name onClick={() => go("Leads", l.id)}>{l.company}</Name><span className="block text-xs text-soft">{where(l)}</span></> },
        { label: "Contact", td: "min-w-40", cell: (l) => <>{l.person}<span className="block text-xs text-soft">{l.designation}</span><span className="block text-xs text-soft"><Phone v={l.mobile ?? l.phone} /></span></> },
        { label: "What they need", td: "max-w-80 min-w-48", cell: (l) => <><span className="line-clamp-2">{l.requirement}</span>{l.event && <span className="block text-xs text-soft">{l.event}</span>}</> },
        { label: "Status", cell: (l, several) => <span className="flex flex-wrap gap-1"><Is l={l} several={several} /></span> },
        { label: "Calls, notes", num: true, cell: (l) => l.touches || "–" }, { label: "Next", cell: (l) => <Next on={l.next_on} /> }, { label: "Owner", cell: (l) => <Owner name={l.owner} /> },
      ]}
      board={{ lanes, moves: (l) => isOurs(l) && !l.party_id, card: (l, several) => <Card title={<Name onClick={() => go("Leads", l.id)}>{l.company}</Name>} sub={[l.person, where(l)].filter(Boolean).join(" · ")} text={l.requirement} badges={<><Heat v={l.category} />{l.status_name && l.status !== "won" && <Badge>{l.status_name}</Badge>}<Whose r={l} several={several} /></>} owner={l.owner} foot={l.next_on && <Next on={l.next_on} />} /> }}
      add={{ label: "New lead", onClick: () => form() }} empty={{ icon: Target, title: "No leads yet", text: "A lead is a company that may buy. Add the first from an exhibition, a call or an enquiry." }} />
  );
}

function Lead({ l, props, form }: { l: Row; props: ScreenProps; form: (l: Row) => void }) {
  const { data, open, go } = props;
  const move = (status: string, title: string, button: string) => open(statusForm(l, status, title, button));
  return (
    <>
      <Back to="All leads" onClick={() => go("Leads")} />
      <Panel title={l.company} note={<span className="flex flex-wrap gap-1.5"><Badge tone={leadStatus(l).tone}>{leadStatus(l).label}</Badge><Heat v={l.category} /><Whose r={l} />{l.vip && <Badge tone="warn">VIP · {l.vip}</Badge>}{l.priority && <Badge>{l.priority}</Badge>}</span>}
        action={<>
          {isOurs(l) && !l.party_id && (l.status === "not_relevant" ? <Button onClick={() => move("contacted", "Bring back", "Bring back")}>Bring back</Button> : <Button onClick={() => move("not_relevant", "Not relevant", "Mark not relevant")}><Ban size={16} aria-hidden />Not relevant</Button>)}
          {isOurs(l) && <Button onClick={() => form(l)}><Pencil size={16} aria-hidden />Change</Button>}
          {isOurs(l) && !l.party_id && <Button tone="main" onClick={() => open(customerForm(l, data))}><UserCheck size={16} aria-hidden />Make a customer</Button>}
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
