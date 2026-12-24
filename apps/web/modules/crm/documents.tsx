"use client";
// Files of Sales, on their own or about a customer, a lead, a deal or a campaign. They open from here.
import { Download, FileImage, FileSpreadsheet, FileText, FolderOpen, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { act, ApiError, day, isOneOf, sendFile, type Row } from "../../shared/lib";
import { useStart, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, More, Button, Panel, type Field, type FormSpec } from "../../shared/ui";
import { customers, isOurs, Whose } from "./common";
import { by, Listing, Rows, type Column } from "./listing";

type On = { kind: "lead" | "party" | "deal" | "campaign"; id: string; name: string };
const KINDS = ["Catalogue", "Price list", "Technical data sheet", "Certificate or test report", "Purchase order", "Agreement", "Photo", "Other"];
const KEPT = ".pdf,.png,.jpg,.jpeg,.webp,.gif,.heic,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.zip";
const MOST = 20 * 1024 * 1024;
const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const ending = (f: string) => f.split(".").pop()!.toLowerCase();
const Icon = ({ f }: { f: string }) => {
  const I = /^(png|jpe?g|webp|gif|heic)$/.test(ending(f)) ? FileImage : /^(xlsx?|csv)$/.test(ending(f)) ? FileSpreadsheet : FileText;
  return <I size={18} aria-hidden className="mt-0.5 shrink-0 text-brand" />;
};

/** Chooses files, by a click or by dropping them on it. */
function FilePicker({ onPick }: { onPick: (files: File[]) => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [over, setOver] = useState(false);
  const pick = (list: FileList | null) => { const all = [...(list ?? [])]; if (all.length) { setFiles(all); onPick(all); } };
  return (
    <label onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files); }}
      className={`grid cursor-pointer justify-items-center gap-1 rounded-xl border border-dashed px-4 py-6 text-center has-focus-visible:outline-2 has-focus-visible:outline-brand ${over ? "border-brand bg-brand-soft" : "border-edge hover:bg-page"}`}>
      <Upload size={20} aria-hidden className="text-brand" />
      <span className="font-medium">{files.length ? "Choose other files" : "Choose files, or drop them here"}</span>
      <span className="text-xs text-soft">PDF, pictures, Word, Excel, PowerPoint or ZIP, up to 20 MB each</span>
      <input type="file" multiple accept={KEPT} className="sr-only" onChange={(e) => pick(e.target.files)} />
      {files.length > 0 && <ul className="mt-2 w-full divide-y divide-line text-left">{files.map((f) => <li key={f.name} className="flex justify-between gap-3 py-1.5"><span className="min-w-0 break-words">{f.name}</span><span className={`whitespace-nowrap ${f.size > MOST ? "font-medium text-bad" : "text-soft"}`}>{size(f.size)}</span></li>)}</ul>}
    </label>
  );
}

function addForm(on?: On, about: Field[] = []): FormSpec {
  let files: File[] = [];
  const sent = new Set<File>();   // so that trying again after a failure does not add the same file twice
  return {
    title: on ? `New document: ${on.name}` : "New document", page: { back: on ? on.name : "documents", icon: FolderOpen }, action: "crm/add-document", button: "Add", done: "Document added",
    fields: [...about, { name: "kind", label: "What it is", type: "select", options: KINDS.map((k) => ({ value: k, label: k })) }, { name: "note", label: "Note", optional: true }],
    extra: () => <div className="sm:order-first"><FilePicker onPick={(f) => { files = f; }} /></div>,
    body: () => ({}),
    send: async (v) => {
      if (!files.length) throw new ApiError("Choose a file", "INPUT");
      const large = files.find((f) => f.size > MOST);
      if (large) throw new ApiError(`${large.name} is larger than 20 MB`, "INPUT");
      const [kind, id] = on ? [on.kind, on.id] : v.about ? v.about.split(":") : [null, null];
      for (const f of files) {
        if (sent.has(f)) continue;
        const { result } = await act<{ result: string }>("crm/add-document", { on: kind, id, name: f.name.replace(/\.[^.]+$/, "") || f.name, kind: v.kind, note: v.note, fileName: f.name, size: f.size });
        await sendFile("crm/document", result, f);
        sent.add(f);
      }
    },
  };
}

/** The columns of the documents, and what can be done with each. about names the record it is on. */
function useDocuments(props: ScreenProps, about = false): Column[] {
  const { me } = useMe();
  const { open, go } = props;
  const change = (d: Row) => open({
    title: `Change ${d.name}`, action: "crm/save-document", button: "Save", done: "Document saved",
    fields: [{ name: "name", label: "Name", initial: d.name }, { name: "kind", label: "What it is", type: "select", initial: d.kind, options: KINDS.map((k) => ({ value: k, label: k })) }, { name: "note", label: "Note", optional: true, initial: d.note ?? "" }],
    body: (v) => ({ ...v, id: d.id }),
  });
  const remove = (d: Row) => open({ title: `Remove ${d.name}`, about: "It no longer shows for anyone.", danger: true, action: "crm/remove-document", button: "Remove", done: "Document removed", fields: [], body: () => ({ id: d.id }) });
  const place = (d: Row): [string, string] | null => (d.party_id ? ["Accounts", d.party_id] : d.lead_id ? ["Leads", d.lead_id] : d.deal_id ? ["Deals", d.deal_id] : d.campaign_id ? ["Campaigns", d.campaign_id] : null);
  return [
    { label: "Document", td: "min-w-56", cell: (d) => <span className="flex gap-2.5"><Icon f={d.file_name} /><span className="min-w-0"><a href={`/api/crm/document?id=${d.id}`} target="_blank" rel="noreferrer" className="font-medium break-words hover:text-brand hover:underline">{d.name}</a>
      {d.note && <span className="block text-xs text-soft">{d.note}</span>}<span className="block text-xs text-soft uppercase">{ending(d.file_name)}</span></span></span> },
    { label: "What it is", cell: (d) => <Badge>{d.kind}</Badge> },
    ...(about ? [{ label: "About", td: "min-w-40", cell: (d: Row, several: boolean) => {
      const at = place(d);
      return <>{at ? <button type="button" className="text-left hover:text-brand hover:underline" onClick={() => go(...at)}>{d.about}</button> : <span className="text-soft">General</span>}{!isOurs(d) && <span className="ml-2"><Whose r={d} several={several} /></span>}</>;
    } }] : []),
    { label: "Size", num: true, cell: (d) => size(d.size) },
    { label: "Added", td: "whitespace-nowrap", cell: (d) => <>{day(d.created_at.slice(0, 10))}<span className="block text-xs text-soft">{d.added_by_name}</span></> },
    { label: "", cell: (d) => (
      <div className="flex items-center justify-end gap-2">
        <a href={`/api/crm/document?id=${d.id}`} download={d.file_name} aria-label={`Download ${d.name}`} className="inline-grid place-items-center rounded-lg border border-line bg-panel px-2 py-1.5 hover:bg-page max-sm:px-3 max-sm:py-2"><Download size={16} aria-hidden /></a>
        {(d.added_by === me.id || isOneOf(me, "SALES_HEAD")) && <More of={d.name} items={[{ label: "Change", icon: Pencil, onClick: () => change(d) }, { label: "Remove", icon: Trash2, onClick: () => remove(d) }]} />}
      </div>
    ) },
  ];
}

/** The documents of one record, and a button to add to them. */
export function DocumentsOf({ on, rows, props }: { on: On; rows: Row[]; props: ScreenProps }) {
  const columns = useDocuments(props);
  return <Panel title="Documents" action={<Button onClick={() => props.open(addForm(on))}><Plus size={16} aria-hidden />New document</Button>}><Rows rows={rows} columns={columns} empty="No documents yet." /></Panel>;
}

export function Documents(props: ScreenProps) {
  const { data, open } = props;
  const all = data.documents!, columns = useDocuments(props, true);
  const add = () => open(addForm(undefined, [{
    name: "about", label: "About", type: "select", optional: true,
    options: [{ value: "", label: "General, for everyone in Sales" }, ...data.campaigns!.map((c) => ({ value: `campaign:${c.id}`, label: `${c.name} · campaign` })), ...customers(data.customers!).map((c) => ({ ...c, value: `party:${c.value}` })),
      ...data.leads!.filter((l) => isOurs(l) && !l.party_id && l.status !== "not_relevant").map((l) => ({ value: `lead:${l.id}`, label: [l.company, l.person, "lead"].filter(Boolean).join(" · ") }))],
  }]));
  useStart({ document: add });
  const on = (d: Row) => (d.party_id ? "Account" : d.lead_id ? "Lead" : d.deal_id ? "Deal" : d.campaign_id ? "Campaign" : "General");
  return (
    <Listing id="documents" noun="documents" rows={all} search={{ label: "Search name, note or customer", in: ["name", "file_name", "kind", "note", "about", "added_by_name"] }} columns={columns}
      tabs={[{ value: "all", label: "All", is: () => true }, ...KINDS.filter((k) => all.some((d) => d.kind === k)).map((k) => ({ value: k, label: k, is: (d: Row) => d.kind === k }))]}
      groups={[{ label: "About", of: on, order: ["General", "Account", "Lead", "Deal", "Campaign"] }, { label: "Added by", of: (d) => d.added_by_name }]}
      orders={[{ label: "Newest first" }, { label: "Name, A to Z", by: by("name") }, { label: "Largest first", by: by("size", -1, true) }]}
      add={{ label: "New document", onClick: add }} empty={{ icon: FolderOpen, title: "No documents yet", text: "Catalogues, price lists, data sheets and agreements, for everyone in Sales or about one customer." }} />
  );
}
