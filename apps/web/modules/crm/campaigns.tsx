"use client";
// What Ray Colors does to be found: exhibitions, mailings, visits. A lead belongs to the campaign its form names.
import { Megaphone, Pencil, Plus } from "lucide-react";
import { day, wholeRupees, type Row } from "../../shared/lib";
import { useStart, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, Panel, Table, useFind } from "../../shared/ui";
import { Back, choices, Facts, isOurs, leadStatus, ownerOr, people, Phone, useSome } from "./common";
import { DocumentsOf } from "./documents";
import { useLeadForm } from "./leads";
import { by, Card, Listing, Name, Owner } from "./listing";

const STATUS: Record<string, { label: string; tone: "plain" | "good" | "warn" | "bad" }> = {
  planned: { label: "Planned", tone: "plain" }, active: { label: "Running", tone: "warn" }, done: { label: "Finished", tone: "good" }, cancelled: { label: "Cancelled", tone: "bad" },
};
const TYPES = ["Exhibition", "Email", "WhatsApp", "Phone calls", "Customer visits", "Advertisement", "Social media", "Seminar", "Other"];
const dates = (c: Row) => (c.starts_on || c.ends_on ? [...new Set([c.starts_on, c.ends_on].filter(Boolean).map(day))].join(" – ") : "–");
const plain = (v?: string | null) => v?.replace(/\.00$/, "") ?? "";
const same = (a: string | null, b: string) => a?.toLowerCase() === b.toLowerCase();

export function Campaigns(props: ScreenProps) {
  const { data, open, go, record } = props;
  const { me } = useMe();
  const all = data.campaigns!, owners = data["crm-people"]!;
  const form = (c?: Row, start: { name?: string; type?: string } = {}) => open({
    title: c ? `Change ${c.name}` : "New campaign", page: { back: c ? "the campaign" : "campaigns", icon: Megaphone }, action: "crm/save-campaign", button: "Save", done: c ? "Campaign saved" : "Campaign added",
    fields: [
      { name: "name", label: "Name", initial: c?.name ?? start.name ?? "", hint: "For example Plastindia 2026." },
      { name: "type", label: "Type", type: "select", initial: c?.type ?? start.type ?? "Exhibition", options: choices(TYPES).slice(1) },
      { name: "status", label: "Status", type: "choice", initial: c?.status ?? "planned", options: Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label })) },
      { name: "startsOn", label: "Starts", type: "date", optional: true, initial: c?.starts_on ?? "" }, { name: "endsOn", label: "Ends", type: "date", optional: true, initial: c?.ends_on ?? "" },
      { name: "place", label: "Place", optional: true, initial: c?.place ?? "" },
      { name: "budget", label: "Budget, ₹", type: "kg", optional: true, initial: plain(c?.budget) }, { name: "spent", label: "Spent, ₹", type: "kg", optional: true, initial: plain(c?.spent) },
      { name: "ownerId", label: "Whose campaign", type: "select", options: people(owners), initial: ownerOr(owners, me.id, c?.owner_id) },
      { name: "details", label: "Details", type: "note", optional: true, initial: c?.details ?? "" },
    ],
    body: (v) => ({ ...v, id: c?.id }),
  });
  useStart({ campaign: () => form() });

  const one = record && all.find((c) => c.id === record);
  if (one) return <Campaign c={one} props={props} change={() => form(one)} />;

  // Exhibitions that leads were met at, but that are not a campaign yet.
  const met = new Map<string, number>();
  for (const l of data.leads!) if (l.event && isOurs(l) && !all.some((c) => same(l.event, c.name))) met.set(l.event, (met.get(l.event) ?? 0) + 1);
  return (
    <>
      {met.size > 0 && (
        <Panel title="Exhibitions your leads came from" note="Add one as a campaign to see its cost beside its leads.">
          <ul className="divide-y divide-line">
            {[...met].map(([name, n]) => <li key={name} className="flex items-center justify-between gap-4 px-4 py-3"><span><b className="font-medium">{name}</b> <span className="text-soft">{n} {n === 1 ? "lead" : "leads"}</span></span><Button small onClick={() => form(undefined, { name, type: "Exhibition" })}>Add as a campaign</Button></li>)}
          </ul>
        </Panel>
      )}
      <Listing id="campaigns" noun="campaigns" rows={all} search={{ label: "Search campaign or place", in: ["name", "type", "place", "details", "owner"] }}
        tabs={[{ value: "all", label: "All", is: () => true }, ...Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label, is: (c: Row) => c.status === value }))]} groups={[{ label: "Type", of: (c) => c.type }, { label: "Owner", of: (c) => c.owner }]}
        orders={[{ label: "Newest first" }, { label: "Most leads", by: by("leads", -1, true) }, { label: "Cost per lead, lowest", by: by("per_lead", 1, true) }, { label: "Name, A to Z", by: by("name") }]}
        columns={[
          { label: "Campaign", td: "min-w-48", cell: (c) => <><Name onClick={() => go("Campaigns", c.id)}>{c.name}</Name><span className="block text-xs text-soft">{[c.type, c.place].filter(Boolean).join(" · ")}</span></> },
          { label: "When", td: "whitespace-nowrap", cell: dates }, { label: "Status", cell: (c) => <Badge tone={STATUS[c.status]!.tone}>{STATUS[c.status]!.label}</Badge> },
          { label: "Leads", num: true, cell: (c) => c.leads }, { label: "Spoken to", num: true, cell: (c) => c.spoken }, { label: "Customers", num: true, cell: (c) => c.won },
          { label: "Spent", num: true, cell: (c) => <>{c.spent ? wholeRupees(c.spent) : "–"}{c.budget && <span className="block text-xs text-soft">of {wholeRupees(c.budget)}</span>}</> },
          { label: "Cost per lead", num: true, cell: (c) => (c.per_lead ? wholeRupees(c.per_lead) : "–") }, { label: "Owner", cell: (c) => <Owner name={c.owner} /> },
        ]}
        board={{ card: (c) => <Card title={<Name onClick={() => go("Campaigns", c.id)}>{c.name}</Name>} sub={[c.type, c.place, dates(c) !== "–" && dates(c)].filter(Boolean).join(" · ")} badges={<><Badge tone={STATUS[c.status]!.tone}>{STATUS[c.status]!.label}</Badge><Badge>{c.leads} leads</Badge>{c.per_lead && <span className="text-xs text-soft">{wholeRupees(c.per_lead)} per lead</span>}</>} owner={c.owner} /> }}
        add={{ label: "New campaign", onClick: () => form() }} empty={{ icon: Megaphone, title: "No campaigns yet", text: "An exhibition, a mailing or a visit round, with what it cost and the leads it brought." }} />
    </>
  );
}

function Campaign({ c, props, change }: { c: Row; props: ScreenProps; change: () => void }) {
  const { data, go } = props;
  const lead = useLeadForm(props);
  const [found, find] = useFind(data.leads!.filter((l) => isOurs(l) && same(l.event, c.name)), ["company", "person", "mobile", "phone", "city", "requirement"], "Find a lead");
  const [rows, more] = useSome(found);
  return (
    <>
      <Back to="All campaigns" onClick={() => go("Campaigns")} />
      <Panel title={c.name} note={<Badge tone={STATUS[c.status]!.tone}>{STATUS[c.status]!.label}</Badge>} action={<Button onClick={change}><Pencil size={16} aria-hidden />Change</Button>}>
        <Facts items={[
          ["Type", c.type], ["When", dates(c)], ["Place", c.place], ["Budget", c.budget && wholeRupees(c.budget)], ["Spent", c.spent && wholeRupees(c.spent)], ["Cost per lead", c.per_lead && wholeRupees(c.per_lead)],
          ["Leads", `${c.leads}, ${c.spoken} spoken to`], ["Became customers", String(c.won)], ["Owner", c.owner], ["Details", c.details],
        ]} />
      </Panel>
      <Panel title="Leads" action={<>{find}<Button tone="main" onClick={() => lead(undefined, c.name)}><Plus size={16} aria-hidden />New lead</Button></>}>
        <Table head={["Company", "Contact", "What they need", "Status", "Owner"]} empty={c.leads ? "Nothing matches." : "No leads yet. Choose this campaign on a lead’s form."}>
          {rows.map((l) => (
            <tr key={l.id}>
              <td className="min-w-44"><button type="button" className="text-left font-medium hover:text-brand hover:underline" onClick={() => go("Leads", l.id)}>{l.company}</button><span className="block text-xs text-soft">{[l.city, l.state].filter(Boolean).join(", ")}</span></td>
              <td>{l.person}<span className="block text-xs text-soft"><Phone v={l.mobile ?? l.phone} /></span></td>
              <td className="max-w-80 min-w-48"><span className="line-clamp-2">{l.requirement}</span></td>
              <td><Badge tone={leadStatus(l).tone}>{leadStatus(l).label}</Badge></td>
              <td className="whitespace-nowrap">{l.owner}</td>
            </tr>
          ))}
        </Table>
        {more}
      </Panel>
      <DocumentsOf on={{ kind: "campaign", id: c.id, name: c.name }} rows={data.documents!.filter((d) => d.campaign_id === c.id)} props={props} />
    </>
  );
}
