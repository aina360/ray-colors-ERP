"use client";
// What each customer needs, from inquiry to won or lost.
import { Pencil, Plus, Shuffle } from "lucide-react";
import { useState } from "react";
import { day, rupees, type Row } from "../../shared/lib";
import { useStart, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, Panel, Table, useFind, type FormSpec } from "../../shared/ui";
import { Back, choices, customers, dealStage, extras, Facts, History, isOurs, Kept, Next, ownerOr, people, Phone, SOURCES, STAGES, Tabs, useBusiness, useSome, Whose } from "./common";
import { DocumentsOf } from "./documents";
import { QuotesOf } from "./quotes";

export const dealForm = (data: ScreenProps["data"], me: string, d?: Row, party?: Row): FormSpec => {
  const at = d?.party_id ?? party?.id;
  return {
    title: d ? `Change ${d.title}` : party ? `New deal: ${party.name}` : "New deal", wide: true, extra: () => null, action: "crm/save-deal", button: "Save", done: d ? "Deal saved" : "Deal added",
    fields: [
      { name: "title", label: "What they need", initial: d?.title ?? "", hint: "For example Green Masterbatch, 200 kg." },
      ...(at ? [] : [{ name: "partyId", label: "Customer", type: "select" as const, optional: !!d, options: [{ value: "", label: d ? d.company : "Choose" }, ...customers(data.customers!)], hint: "A new customer starts as a lead." }]),
      ...(at ? [{ name: "contactId", label: "Contact", type: "select" as const, optional: true, initial: d?.contact_id ?? "", options: [{ value: "", label: "Not known" }, ...data.contacts!.filter((c) => c.party_id === at).map((c) => ({ value: c.id as string, label: c.name as string }))] }] : []),
      { name: "amount", label: "Worth, ₹", type: "kg", optional: true, initial: d?.amount?.replace(/\.00$/, "") ?? "" },
      { name: "isNew", label: "Business", type: "select", initial: String(d?.is_new ?? !party), options: [{ value: "true", label: "New" }, { value: "false", label: "Existing" }] },
      { name: "closesOn", label: "Expected by", type: "date", optional: true, initial: d?.closes_on ?? "" },
      { name: "source", label: "Came from", type: "select", optional: true, initial: d?.source ?? "", options: choices(SOURCES) },
      { name: "ownerId", label: "Whose deal", type: "select", options: people(data["crm-people"]!), initial: ownerOr(data["crm-people"]!, me, d?.owner_id) },
      { name: "details", label: "Details", type: "note", optional: true, initial: d?.details ?? "" },
    ],
    body: (v) => ({ partyId: at, ...v, isNew: v.isNew === "true", id: d?.id }),
  };
};
const moveForm = (d: Row): FormSpec => ({
  title: `Move ${d.title}`, about: `${d.company}. Now at ${STAGES[d.stage]!.label}.`, action: "crm/move-deal", button: "Move", done: "Deal moved",
  fields: [
    { name: "stage", label: "To", type: "select", options: Object.entries(STAGES).filter(([s]) => s !== d.stage).map(([value, s]) => ({ value, label: s.label })) },
    { name: "note", label: "Note", type: "note", optional: true, hint: "If it is lost, say why." },
  ],
  body: (v) => ({ ...v, id: d.id }),
});

export function Deals(props: ScreenProps) {
  const { data, record, open, go } = props;
  const { me } = useMe();
  const [stage, setStage] = useState("open");
  const all = data.deals!;
  const [mine, businesses, several] = useBusiness(all);
  const is = (d: Row, s: string) => s === "all" || (s === "open" ? !["won", "lost"].includes(d.stage) : d.stage === s);
  const [found, find] = useFind(mine.filter((d) => is(d, stage)), ["title", "company", "contact", "details", "owner"], "Find a deal or customer");
  const [rows, more] = useSome(found);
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
  return (
    <Panel note={<div className="grid gap-2">{businesses}<Tabs label="Stage" value={stage} set={setStage} items={[["open", "Open"], ...Object.entries(STAGES).map(([k, s]) => [k, s.label]), ["all", "All"]].map(([value, label]) => ({ value: value!, label: label!, n: mine.filter((d) => is(d, value!)).length }))} /></div>}
      action={<>{find}<Button tone="main" onClick={add}><Plus size={16} aria-hidden />New deal</Button></>}>
      <Table head={["Requirement", "Customer", "Stage", { n: "Worth" }, "Expected by", "Next", "Owner", ""]} empty={all.length ? "Nothing matches." : "No deals yet."}>
        {rows.map((d) => (
          <tr key={d.id}>
            <td className="min-w-52"><button type="button" className="text-left font-medium hover:text-brand hover:underline" onClick={() => go("Deals", d.id)}>{d.title}</button>{d.details && <span className="line-clamp-2 max-w-96 text-xs text-soft">{d.details}</span>}</td>
            <td className="min-w-40">{d.company}<span className="block text-xs text-soft">{d.contact}</span></td>
            <td><span className="flex flex-wrap gap-1"><Badge tone={dealStage(d).tone}>{dealStage(d).label}</Badge><Whose r={d} several={several} /></span>{d.lost_reason && <span className="block max-w-48 text-xs text-soft">{d.lost_reason}</span>}</td>
            <td className="num">{d.amount ? rupees(d.amount) : "–"}</td>
            <td className="whitespace-nowrap">{day(d.closes_on)}</td>
            <td><Next on={d.next_on} /></td>
            <td className="whitespace-nowrap">{d.owner}</td>
            <td className="text-right">{isOurs(d) && <Button small onClick={() => open(moveForm(d))}>Move</Button>}</td>
          </tr>
        ))}
      </Table>
      {more}
    </Panel>
  );
}
