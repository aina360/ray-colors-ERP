"use client";
// Quotes with their products, and their revisions. Those of Darteno and Ray Nano came from Zoho and are only read.
import { FilePen, FilePlus2, FileText, Pencil, Shuffle } from "lucide-react";
import { useEffect, useState } from "react";
import { day, getList, kg, rupees, type Row } from "../../shared/lib";
import { useStart, type Data, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, Panel, Table, type FormSpec } from "../../shared/ui";
import { Back, customers, Facts, History, isOurs, Mail, OURS, ownerOr, people, Phone, today, Whose } from "./common";
import { by, Card, Listing, Name, Owner, Rows, sumOf, type Column } from "./listing";

type Tone = "plain" | "good" | "warn" | "bad";
export const QUOTE: Record<string, { label: string; tone: Tone }> = {
  draft: { label: "Draft", tone: "plain" }, sent: { label: "Sent", tone: "warn" }, negotiation: { label: "Negotiation", tone: "warn" }, won: { label: "Won", tone: "good" }, lost: { label: "Lost", tone: "bad" },
};
// Zoho wrote the revision into some of the numbers already.
const numberOf = (q: Row, none = "No number") => `${q.quote_no ?? none}${q.revision && !q.quote_no?.endsWith(`-R${q.revision}`) ? ` · R${q.revision}` : ""}`;
const Stage = ({ q }: { q: Row }) => <Badge tone={QUOTE[q.stage]!.tone}>{QUOTE[q.stage]!.label}</Badge>;
const short = (v: string) => v.replace(/\.0+$/, "");
const inDays = (n: number) => new Date(Date.parse(today()) + n * 864e5).toISOString().slice(0, 10);

type Start = { party?: Row; deal?: Row; quote?: Row; lines?: Row[]; revise?: boolean };
/** A new quote, for a customer or a deal if one is given; or a draft to change, or a sent one to revise. */
export function quoteForm(data: Data, me: string, { party, deal, quote: q, lines, revise }: Start = {}): FormSpec {
  const at: string | undefined = q?.party_id ?? deal?.party_id ?? party?.id, products = data.products!.map((p) => ({ value: p.id as string, label: p.item_name as string }));
  const pick = (label: string, rows: { value: string; label: string }[]) => [{ value: "", label }, ...rows];
  return {
    title: revise ? `Revise ${numberOf(q!, q!.subject)}` : q ? `Change ${numberOf(q, q.subject)}` : at ? `New quote: ${deal?.company ?? party!.name}` : "New quote",
    about: revise ? "The one that was sent is kept. This makes the next revision, as a draft." : undefined,
    page: { back: q ? "the quote" : deal ? "the deal" : party ? "the account" : "quotes", icon: FileText }, action: "crm/save-quote", button: "Save", done: q && !revise ? "Quote saved" : "Quote made, as a draft",
    fields: [
      ...(at || q ? [] : [{ name: "partyId", label: "Customer", type: "select" as const, options: pick("Choose", customers(data.customers!)), hint: "A new customer starts as a lead." }]),
      { name: "subject", label: "What it is for", initial: q?.subject ?? deal?.title ?? "", hint: "For example Green Masterbatch, 200 kg." },
      { name: "validTill", label: "Valid until", type: "date", initial: q && !revise && q.valid_till >= today() ? q.valid_till : inDays(15) },
      ...(at ? [
        { name: "contactId", label: "Contact", type: "select" as const, optional: true, initial: q?.contact_id ?? deal?.contact_id ?? "", options: pick("Not known", data.contacts!.filter((c) => c.party_id === at).map((c) => ({ value: c.id as string, label: c.name as string }))) },
        { name: "dealId", label: "Deal", type: "select" as const, optional: true, initial: q?.deal_id ?? deal?.id ?? "", options: pick("None", data.deals!.filter((d) => d.party_id === at).map((d) => ({ value: d.id as string, label: d.title as string }))) },
      ] : []),
      { name: "discount", label: "Discount on the whole quote, ₹", type: "kg", optional: true, initial: q && Number(q.discount) ? short(q.discount) : "" },
      { name: "ownerId", label: "Whose quote", type: "select", options: people(data["crm-people"]!), initial: ownerOr(data["crm-people"]!, me, q?.owner_id) },
      { name: "address", label: "Address on the quote", optional: true, initial: q?.address ?? "" },
      { name: "terms", label: "Terms", type: "note", optional: true, initial: q?.terms ?? "", hint: "Payment, delivery and anything else agreed." },
    ],
    lines: {
      name: "Product",
      fields: [
        { name: "itemId", label: "Product", type: "select", options: pick("Choose", products) }, { name: "kg", label: "Kg", type: "kg" }, { name: "rate", label: "Rate per kg, ₹", type: "kg" },
        { name: "taxPct", label: "GST, %", type: "kg", initial: "18" }, { name: "discount", label: "Discount, ₹", type: "kg", optional: true }, { name: "hsn", label: "HSN code", optional: true }, { name: "description", label: "Remark", optional: true },
      ],
      initial: lines?.map((l) => ({ itemId: l.item_id ?? "", kg: short(l.qty), rate: short(l.rate), taxPct: short(l.tax_pct), discount: Number(l.discount) ? short(l.discount) : "", hsn: l.hsn ?? "", description: l.description ?? "" })),
    },
    body: (v, typed) => ({ partyId: at, ...v, id: revise ? null : q?.id, revisesId: revise ? q!.id : null, lines: typed }),
  };
}
const moveForm = (q: Row, to?: string): FormSpec => ({
  title: `What happened to ${numberOf(q, q.subject)}`, about: `${q.company}. Now ${QUOTE[q.stage]!.label.toLowerCase()}.`, action: "crm/move-quote", button: "Save", done: "Quote moved",
  fields: [
    { name: "stage", label: "It is now", type: "select", initial: to, options: Object.entries(QUOTE).filter(([s]) => s !== "draft" && s !== q.stage).map(([value, s]) => ({ value, label: s.label })) },
    { name: "note", label: "Note", type: "note", optional: true, hint: "If it is lost, say why." },
  ],
  body: (v) => ({ ...v, id: q.id }),
});

const Till = ({ q }: { q: Row }) => <span className={`whitespace-nowrap ${q.is_expired ? "font-medium text-bad" : ""}`}>{day(q.valid_till)}{q.is_expired && <span className="block text-xs font-normal">Expired</span>}</span>;
const quoteColumns = (go: ScreenProps["go"], company = true): Column[] => [
  { label: "Quote", td: "whitespace-nowrap", cell: (q, several) => <><Name onClick={() => go("Quotes", q.id)}>{numberOf(q)}</Name><span className="block text-xs text-soft">{day(q.quoted_on)}</span><Whose r={q} several={several} /></> },
  ...(company ? [{ label: "Customer", td: "min-w-44", cell: (q: Row) => <>{q.company}<span className="block text-xs text-soft">{q.contact}</span></> }] : []),
  { label: "For", td: "min-w-52", cell: (q) => <span className="line-clamp-2 max-w-80">{q.products ?? q.subject}</span> },
  { label: "Stage", cell: (q) => <><Stage q={q} />{q.revised_by_id ? <span className="block text-xs text-soft">Revised since</span> : q.lost_reason && <span className="block max-w-48 text-xs text-soft">{q.lost_reason}</span>}</> },
  { label: "Total with GST", num: true, cell: (q) => rupees(q.total) }, { label: "Valid until", cell: (q) => <Till q={q} /> }, { label: "Owner", cell: (q) => <Owner name={q.owner} /> },
];

function Quote({ q, props }: { q: Row; props: ScreenProps }) {
  const { me } = useMe();
  const { data, open, go } = props;
  const [lines, setLines] = useState<Row[]>();
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    let gone = false;
    getList(`crm/quote-lines?quote=${q.id}`).then((r) => { if (!gone) { setLines(r); setFailed(undefined); } }, (e: Error) => { if (!gone) setFailed(e.message); });
    return () => { gone = true; };
  }, [q.id, data]);
  const ours = q.business === OURS, latest = !q.revised_by_id, before = data.quotes!.find((x) => x.id === q.revises_id);
  // Darteno sells machines by the piece; Ray Colors sells by the kg.
  const unit = ours ? "Kg" : "Quantity";
  const Sum = ({ label, v, strong }: { label: string; v: string; strong?: boolean }) => <div className={`flex justify-between gap-8 ${strong ? "border-t border-line pt-2 text-base font-semibold" : ""}`}><dt>{label}</dt><dd className="tabular-nums">{v}</dd></div>;
  return (
    <>
      <Back to="All quotes" onClick={() => go("Quotes")} />
      <Panel title={`Quote ${numberOf(q, `“${q.subject}”`)}`} note={<span className="flex flex-wrap gap-1.5"><Stage q={q} />{q.is_expired && <Badge tone="bad">Expired</Badge>}{!latest && <Badge>Revised since</Badge>}{!ours && <Badge>{q.business}</Badge>}</span>} action={ours && latest && lines && <>
        {q.stage === "draft" && <Button onClick={() => open(quoteForm(data, me.id, { quote: q, lines }))}><Pencil size={16} aria-hidden />Change</Button>}
        {["sent", "negotiation", "lost"].includes(q.stage) && <Button onClick={() => open(quoteForm(data, me.id, { quote: q, lines, revise: true }))}><FilePen size={16} aria-hidden />Revise</Button>}
        <Button tone="main" onClick={() => open(moveForm(q))}><Shuffle size={16} aria-hidden />{q.stage === "draft" ? "Mark as sent" : "Move"}</Button>
      </>}>
        <Facts items={[
          ["Customer", q.party_id ? <button type="button" className="text-left hover:text-brand hover:underline" onClick={() => go("Accounts", q.party_id)}>{q.company}</button> : q.company],
          ["Contact", q.contact && <>{q.contact} <Phone v={q.contact_phone} /></>], ["Email", q.contact_email && <Mail v={q.contact_email} />], ["For", q.subject],
          ["Deal", q.deal && (q.deal_id ? <button type="button" className="text-left hover:text-brand hover:underline" onClick={() => go("Deals", q.deal_id)}>{q.deal}</button> : q.deal)],
          ["Date", day(q.quoted_on)], ["Valid until", q.valid_till && day(q.valid_till)], ["Address", q.address], ["Terms", q.terms], ["Why it was lost", q.lost_reason], ["Owner", q.owner],
          ["Revises", before && <button type="button" className="text-left hover:text-brand hover:underline" onClick={() => go("Quotes", before.id)}>{numberOf(before)}</button>],
          ["Newer revision", q.revised_by_id && <button type="button" className="text-left font-medium text-brand hover:underline" onClick={() => go("Quotes", q.revised_by_id)}>Open it</button>],
        ]} />
        {!ours && <p className="border-t border-line px-4 py-3 text-xs text-soft">This is {q.business}&apos;s quote, kept as it was in Zoho. Only Management sees it.</p>}
      </Panel>
      <Panel title="Products">
        {failed && <p role="alert" className="px-4 py-3 text-bad">{failed}</p>}
        <Table head={["Product", "HSN code", { n: unit }, { n: "Rate" }, { n: "Discount" }, { n: "Amount" }, { n: "GST" }, { n: "With GST" }]} empty={lines ? "No products." : "Loading…"}>
          {(lines ?? []).map((l) => (
            <tr key={l.id}>
              <td className="min-w-52 font-medium">{l.product}{l.description && <span className="block text-xs font-normal whitespace-pre-line text-soft">{l.description}</span>}</td><td>{l.hsn ?? "–"}</td>
              <td className="num">{kg(l.qty)}</td><td className="num">{rupees(l.rate)}</td><td className="num">{Number(l.discount) ? rupees(l.discount) : "–"}</td><td className="num">{rupees(l.amount)}</td>
              <td className="num">{rupees(l.tax)}<span className="block text-xs text-soft">{short(l.tax_pct)}%</span></td><td className="num">{rupees(String(Number(l.amount) + Number(l.tax)))}</td>
            </tr>
          ))}
        </Table>
        <dl className="ml-auto grid w-full max-w-sm gap-2 border-t border-line px-4 py-4">
          <Sum label="Amount" v={rupees(q.amount)} /><Sum label="GST" v={rupees(q.tax)} />{Number(q.discount) > 0 && <Sum label="Discount" v={`− ${rupees(q.discount)}`} />}<Sum label="Total" v={rupees(q.total)} strong />
        </dl>
      </Panel>
      {!ours && <History on={{ kind: "quote", id: q.id, name: q.subject }} props={props} readOnly />}
    </>
  );
}

const DOTS: Record<string, string> = { draft: "bg-edge", sent: "bg-sky-500", negotiation: "bg-sun", won: "bg-emerald-500", lost: "bg-bad" };
export function Quotes(props: ScreenProps) {
  const { data, record, open, go } = props;
  const { me } = useMe();
  const add = () => open(quoteForm(data, me.id));
  useStart({ quote: add });
  const one = record && data.quotes!.find((q) => q.id === record);
  if (one) return <Quote key={one.id} q={one} props={props} />;
  const stages = Object.entries(QUOTE).map(([value, s]) => ({ value, label: s.label, is: (q: Row) => q.stage === value }));
  return (
    <Listing id="quotes" noun="quotes" rows={data.quotes!} search={{ label: "Search quote, customer or product", in: ["quote_no", "company", "contact", "subject", "products", "deal", "owner"] }} columns={quoteColumns(go)}
      tabs={[{ value: "all", label: "All", is: () => true }, ...stages]} chips={[{ label: "My quotes", is: (q) => q.owner_id === me.id }, { label: "Expired", is: (q) => q.is_expired }, { label: "Latest revision only", is: (q) => !q.revised_by_id }]} groups={[{ label: "Owner", of: (q) => q.owner }]}
      orders={[{ label: "Newest first" }, { label: "Total, highest first", by: by("total", -1, true) }, { label: "Valid until, soonest", by: by("valid_till") }, { label: "Customer, A to Z", by: by("company") }]}
      board={{
        lanes: stages.map((s) => ({ ...s, dot: DOTS[s.value]!, drop: s.value === "draft" ? undefined : (q) => open(moveForm(q, s.value)), note: sumOf("total") })), moves: (q) => q.business === OURS && !q.revised_by_id,
        card: (q, several) => <Card title={<Name onClick={() => go("Quotes", q.id)}>{numberOf(q)}</Name>} sub={[q.company, q.contact].filter(Boolean).join(" · ")} text={q.products ?? q.subject}
          badges={<><span className="font-semibold">{rupees(q.total)}</span>{q.is_expired && <Badge tone="bad">Expired</Badge>}{q.revised_by_id && <Badge>Revised since</Badge>}<Whose r={q} several={several} /></>} owner={q.owner} />,
      }}
      add={{ label: "New quote", onClick: add }} empty={{ icon: FileText, title: "No quotes yet", text: "A quote gives a customer the price of each product. Every revision is kept." }} />
  );
}

/** The quotes of one customer or deal, with a button for the next. */
export function QuotesOf({ rows, start, props }: { rows: Row[]; start: Start; props: ScreenProps }) {
  const { me } = useMe();
  const ours = isOurs(start.party ?? start.deal!);
  return <Panel title="Quotes" action={ours && <Button onClick={() => props.open(quoteForm(props.data, me.id, start))}><FilePlus2 size={16} aria-hidden />Make a quote</Button>}><Rows rows={rows} columns={quoteColumns(props.go, false)} empty="No quotes." /></Panel>;
}
