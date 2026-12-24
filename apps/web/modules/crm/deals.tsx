"use client";
// What each customer needs, from inquiry to won or lost.
import { Handshake, Pencil, Shuffle } from "lucide-react";
import { day, rupees, type Row } from "../../shared/lib";
import { useStart, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, Panel, type FormSpec } from "../../shared/ui";
import { Back, choices, customers, dealStage, extras, Facts, History, isOurs, Kept, Next, ownerOr, people, Phone, SOURCES, STAGES, Whose } from "./common";
import { DocumentsOf } from "./documents";
import { by, Card, LATE, Listing, Name, Owner, sumOf } from "./listing";
import { QuotesOf } from "./quotes";

export const dealForm = (data: ScreenProps["data"], me: string, d?: Row, party?: Row): FormSpec => {
  const at = d?.party_id ?? party?.id;
  return {
    title: d ? `Change ${d.title}` : party ? `New deal: ${party.name}` : "New deal", page: { back: d ? "the deal" : party ? "the account" : "deals", icon: Handshake }, action: "crm/save-deal", button: "Save", done: d ? "Deal saved" : "Deal added",
    fields: [
      { name: "title", label: "What they need", initial: d?.title ?? "", hint: "For example Green Masterbatch, 200 kg." },
      ...(at ? [] : [{ name: "partyId", label: "Customer", type: "select" as const, optional: !!d, options: [{ value: "", label: d ? d.company : "Choose" }, ...customers(data.customers!)], hint: "A new customer starts as a lead." }]),
      ...(at ? [{ name: "contactId", label: "Contact", type: "select" as const, optional: true, initial: d?.contact_id ?? "", options: [{ value: "", label: "Not known" }, ...data.contacts!.filter((c) => c.party_id === at).map((c) => ({ value: c.id as string, label: c.name as string }))] }] : []),
      { name: "amount", label: "Worth, ₹", type: "kg", optional: true, initial: d?.amount?.replace(/\.00$/, "") ?? "" },
      { name: "isNew", label: "Business", type: "choice", initial: String(d?.is_new ?? !party), options: [{ value: "true", label: "New" }, { value: "false", label: "Existing" }] },
      { name: "closesOn", label: "Expected by", type: "date", soon: true, optional: true, initial: d?.closes_on ?? "" },
      { name: "source", label: "Came from", type: "select", optional: true, initial: d?.source ?? "", options: choices(SOURCES) },
      { name: "ownerId", label: "Whose deal", type: "select", options: people(data["crm-people"]!), initial: ownerOr(data["crm-people"]!, me, d?.owner_id) },
      { name: "details", label: "Details", type: "note", optional: true, initial: d?.details ?? "" },
    ],
    body: (v) => ({ partyId: at, ...v, isNew: v.isNew === "true", id: d?.id }),
  };
};
const moveForm = (d: Row, to?: string): FormSpec => ({
  title: `Move ${d.title}`, about: `${d.company}. Now at ${STAGES[d.stage]!.label}.`, action: "crm/move-deal", button: "Move", done: "Deal moved",
  fields: [
    { name: "stage", label: "To", type: "select", initial: to, options: Object.entries(STAGES).filter(([s]) => s !== d.stage).map(([value, s]) => ({ value, label: s.label })) },
    { name: "note", label: "Note", type: "note", optional: true, hint: "If it is lost, say why." },
  ],
  body: (v) => ({ ...v, id: d.id }),
});
const DOTS: Record<string, string> = { inquiry: "bg-sky-500", rnd: "bg-violet-500", trial: "bg-sun", quotation: "bg-brand", won: "bg-emerald-500", lost: "bg-bad" };

export function Deals(props: ScreenProps) {
  const { data, record, open, go } = props;
  const { me } = useMe();
  const all = data.deals!;
  const add = () => open(dealForm(data, me.id));
  useStart({ deal: add });
  const one = record && all.find((d) => d.id === record);
  if (one) {
    return (
      <>
        <Back to="All deals" onClick={() => go("Deals")} />
        <Panel title={one.title} note={<span className="flex flex-wrap gap-1.5"><Badge tone={dealStage(one).tone}>{dealStage(one).label}</Badge><Whose r={one} /></span>} action={<>
          {one.party_id && <Button onClick={() => go("Accounts", one.party_id)}>Open the account</Button>}
          {isOurs(one) && <Button onClick={() => open(dealForm(data, me.id, one))}><Pencil size={16} aria-hidden />Change</Button>}
          {isOurs(one) && <Button tone="main" onClick={() => open(moveForm(one))}><Shuffle size={16} aria-hidden />Move stage</Button>}
        </>}>
          <Facts items={[
            ["Customer", one.company], ["Contact", one.contact && <>{one.contact} <Phone v={one.contact_phone} /></>], ["Worth", one.amount && rupees(one.amount)],
            ["Business", one.is_new === null ? "" : one.is_new ? "New" : "Existing"], ["Chance", one.probability === null ? "" : `${one.probability}%`], [["won", "lost"].includes(one.stage) ? "Closed on" : "Expected by", one.closes_on && day(one.closes_on)],
            ["Came from", one.source], ["Why it was lost", one.lost_reason], ["Details", one.details], ["Owner", one.owner], ["Added", day(one.created_at.slice(0, 10))], ...extras(one),
          ]} />
          <Kept r={one} what="deal" />
        </Panel>
        <QuotesOf rows={data.quotes!.filter((q) => q.deal_id === one.id)} start={{ deal: one }} props={props} />
        <DocumentsOf on={{ kind: "deal", id: one.id, name: one.title }} rows={data.documents!.filter((d) => d.deal_id === one.id)} props={props} />
        <History on={{ kind: "deal", id: one.id, name: one.title }} props={props} people={data["crm-people"]!} readOnly={!isOurs(one)} />
      </>
    );
  }
  const stages = Object.entries(STAGES).map(([value, s]) => ({ value, label: s.label, is: (d: Row) => d.stage === value }));
  const Move = ({ d }: { d: Row }) => (isOurs(d) ? <Button small onClick={() => open(moveForm(d))}>Move</Button> : null);
  return (
    <Listing id="deals" noun="deals" rows={all} search={{ label: "Search deal, customer or person", in: ["title", "company", "contact", "details", "owner"] }}
      tabs={[{ value: "open", label: "All open", is: (d) => !["won", "lost"].includes(d.stage) }, ...stages, { value: "all", label: "All", is: () => true }]} chips={[{ label: "My deals", is: (d) => d.owner_id === me.id }, LATE]}
      groups={[{ label: "Source", of: (d) => d.source, pill: true }, { label: "Owner", of: (d) => d.owner }, { label: "Business", of: (d) => (d.is_new === null ? null : d.is_new ? "New" : "Existing"), order: ["New", "Existing"] }]}
      orders={[{ label: "Newest first" }, { label: "Worth, highest first", by: by("amount", -1, true) }, { label: "Expected by, soonest", by: by("closes_on") }, { label: "Next follow-up, soonest", by: by("next_on") }, { label: "Customer, A to Z", by: by("company") }]}
      columns={[
        { label: "Requirement", td: "min-w-52", cell: (d) => <><Name onClick={() => go("Deals", d.id)}>{d.title}</Name>{d.details && <span className="line-clamp-2 max-w-96 text-xs text-soft">{d.details}</span>}</> },
        { label: "Customer", td: "min-w-40", cell: (d) => <>{d.company}<span className="block text-xs text-soft">{d.contact}</span></> },
        { label: "Stage", cell: (d, several) => <><span className="flex flex-wrap gap-1"><Badge tone={dealStage(d).tone}>{dealStage(d).label}</Badge><Whose r={d} several={several} /></span>{d.lost_reason && <span className="block max-w-48 text-xs text-soft">{d.lost_reason}</span>}</> },
        { label: "Worth", num: true, cell: (d) => (d.amount ? rupees(d.amount) : "–") }, { label: "Expected by", td: "whitespace-nowrap", cell: (d) => day(d.closes_on) }, { label: "Next", cell: (d) => <Next on={d.next_on} /> },
        { label: "Owner", cell: (d) => <Owner name={d.owner} /> }, { label: "", td: "text-right", cell: (d) => <Move d={d} /> },
      ]}
      board={{
        lanes: stages.map((s) => ({ ...s, dot: DOTS[s.value]!, drop: (d) => open(moveForm(d, s.value)), note: sumOf("amount") })), moves: isOurs,
        card: (d, several) => <Card title={<Name onClick={() => go("Deals", d.id)}>{d.title}</Name>} sub={[d.company, d.contact].filter(Boolean).join(" · ")}
          badges={<>{d.amount && <span className="font-semibold">{rupees(d.amount)}</span>}{d.stage_name && <Badge>{d.stage_name}</Badge>}{d.closes_on && <span className="text-xs text-soft">by {day(d.closes_on)}</span>}<Whose r={d} several={several} /></>} owner={d.owner} foot={<Move d={d} />} />,
      }}
      add={{ label: "New deal", onClick: add }} empty={{ icon: Handshake, title: "No deals yet", text: "A deal is what one customer needs, followed from the inquiry to won or lost." }} />
  );
}
