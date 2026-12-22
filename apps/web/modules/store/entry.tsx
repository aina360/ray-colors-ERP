"use client";
// Stock entering the books: goods inward, quality check and the opening balance.
import { Plus } from "lucide-react";
import { ApiError, day, days, isZero, keeps, kg, rupees, time, type Row } from "../../shared/lib";
import { useStart, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, Panel, Table, useFind } from "../../shared/ui";
import { bayOptions, packing } from "./common";

// Material a customer sends back, as on Ray Colors' "Rejected Material" sheet. It goes into Rejection
// under the lot number it was sold with; "used in lot" fills in when a work order takes it.
export function CustomerReturns({ data, open, go }: ScreenProps) {
  const { me } = useMe();
  const [rows, find] = useFind(data["customer-returns"]!, ["return_no", "party", "item_name", "item_code", "from_lot_no", "reason"], "Find party, product or lot");
  const receive = () =>
    open({
      title: "Receive a customer return", about: "It goes into Rejection, keeping the lot number it was sold with. From there it can be issued to a work order, sent for a trial or scrapped.",
      action: "store/receive-customer-return", button: "Receive", done: "Received into Rejection",
      fields: [
        { name: "party", label: "Party" },
        { name: "itemId", label: "Product", type: "select", options: data.items!.filter((i) => i.item_type === "FG").map((i) => ({ value: i.id, label: `${i.item_code} · ${i.item_name}` })) },
        { name: "fromLotNo", label: "Lot number it went out with" },
        { name: "kg", label: "Kg received back", type: "kg" }, ...packing,
        { name: "subLocationId", label: "Put in", type: "select", options: bayOptions(data.places!) },
        { name: "reason", label: "Reason for rejection" },
        { name: "instructions", label: "Reuse or reprocess instructions", type: "note", optional: true },
        { name: "costPerKg", label: "Cost per kg", type: "kg", optional: true, hint: "Only for a lot from before the ERP. Otherwise the lot's own cost is used." },
      ],
      body: (v) => v,
    });
  useStart({ return: keeps(me, "REJECTION") && receive });
  return (
    <Panel action={<>{find}{keeps(me, "REJECTION") && <Button tone="main" onClick={receive}><Plus size={16} aria-hidden />Receive a return</Button>}</>}>
      <Table head={["Return", "Party", "Product", "Reason", { n: "Kg back" }, { n: "Used" }, "Used in lot"]} empty={data["customer-returns"]!.length ? "Nothing matches." : "No customer returns yet."}>
        {rows.map((r) => (
          <tr key={r.id} className={r.is_reversed ? "text-soft" : ""}>
            <td className="font-medium whitespace-nowrap">{r.return_no}<span className="block text-xs font-normal text-soft">{day(r.return_date)} · {r.received_by}</span></td>
            <td>{r.party}</td>
            <td>{r.item_name}<LotLink lot={r.from_lot_no} go={go} /><span className="block text-xs text-soft">{r.spot}</span></td>
            <td>{r.reason}{r.instructions && <span className="block text-xs text-soft">{r.instructions}</span>}</td>
            <td className="num font-semibold">{kg(r.kg)}</td>
            {r.is_reversed ? <td colSpan={2}><Badge>Reversed</Badge></td> : (
              <>
                <td className="num">{isZero(r.used_kg) ? "0" : kg(r.used_kg)}</td>
                <td>{r.used_in_lots ?? <span className="text-soft">Not used yet</span>}</td>
              </>
            )}
          </tr>
        ))}
      </Table>
    </Panel>
  );
}

export function GoodsInward({ data, open, go }: ScreenProps) {
  const { me } = useMe();
  const [rows, find] = useFind(data["goods-inward"]!, ["grn_no", "supplier", "po_ref", "item_name", "lot_no", "supplier_batch_no"], "Find supplier, batch or item");
  const receive = () =>
    open({
      title: "Receive goods", about: "Everything received goes into Quarantine. It reaches RM only when QC clears it.", action: "store/receive-goods", button: "Receive", done: "Received into Quarantine",
      fields: [
        { name: "supplier", label: "Supplier" },
        { name: "poRef", label: "PO number", optional: true },
        { name: "grnDate", label: "Date received", type: "date", optional: true, hint: "Left empty, today." },
      ],
      lines: {
        name: "Line",
        fields: [
          { name: "item_id", label: "Item", type: "select", options: data.items!.filter((i) => i.item_type !== "FG").map((i) => ({ value: i.id, label: i.item_name })) },
          { name: "supplier_batch_no", label: "Supplier batch no." },
          { name: "kg", label: "Kg", type: "kg" },
          { name: "rate", label: "Landed rate per kg", type: "kg" },
          { name: "bags", label: "Bags", type: "bags", optional: true },
          { name: "loose_kg", label: "Loose kg", type: "kg", optional: true },
          { name: "sub_location_id", label: "Put in", type: "select", options: bayOptions(data.places!) },
        ],
      },
      body: (v, lines) => ({ ...v, lines }),
    });
  useStart({ receive: keeps(me, "QUARANTINE") && receive });
  return (
    <Panel action={<>{find}{keeps(me, "QUARANTINE") && <Button tone="main" onClick={receive}><Plus size={16} aria-hidden />Receive goods</Button>}</>}>
      <Table head={["Receipt", "Supplier", "Material", "Batch", { n: "Received" }, { n: "Cleared" }, { n: "Held" }, { n: "Rejected" }, { n: "Rate" }]} empty={data["goods-inward"]!.length ? "Nothing matches." : "Nothing received yet."}>
        {rows.map((g) => (
          <tr key={g.id} className={g.is_reversed ? "text-soft" : ""}>
            <td className="font-medium whitespace-nowrap">{g.grn_no}<span className="block text-xs font-normal text-soft">{day(g.grn_date)} · {g.received_by}</span></td>
            <td>{g.supplier}{g.po_ref && <span className="block text-xs text-soft">{g.po_ref}</span>}</td>
            <td>{g.item_name}<LotLink lot={g.lot_no} go={go} /></td>
            <td className="whitespace-nowrap">{g.supplier_batch_no}</td>
            <td className="num font-semibold">{kg(g.kg_received)}</td>
            {g.is_reversed ? <td colSpan={3}><Badge>Reversed</Badge></td> : (
              <>
                <td className="num">{kg(g.kg_cleared)}</td>
                <td className="num">{isZero(g.kg_held) ? "0" : <span className="text-warn">{kg(g.kg_held)}</span>}</td>
                <td className="num">{isZero(g.kg_rejected) ? "0" : <span className="text-bad">{kg(g.kg_rejected)}</span>}</td>
              </>
            )}
            <td className="num">{rupees(g.landed_rate_per_kg)}</td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}

export const LotLink = ({ lot, go }: { lot: string; go: ScreenProps["go"] }) => (
  <button type="button" className="mt-0.5 block text-left text-xs font-medium whitespace-nowrap text-brand underline-offset-2 hover:underline" onClick={() => go("Trace", lot)}>Lot {lot}</button>
);

const LAB_SAYS: Record<string, string> = { passed: "passed in the Lab", failed: "failed in the Lab", released: "accepted on deviation" };

export function Quality({ data, open, go }: ScreenProps) {
  const { me } = useMe();
  const about = (s: Row) => <>{s.item_name}, lot {s.lot_no}{s.supplier && `, from ${s.supplier}`}. <b className="text-ink">{kg(s.qty_kg)} kg</b> is in Quarantine.</>;
  const clear = (s: Row) =>
    open({
      title: "Clear for production", about: about(s), action: "store/qc-decide", button: "Clear", done: `Lot ${s.lot_no} cleared into RM`,
      fields: [
        { name: "kg", label: "Kg cleared", type: "kg", initial: s.qty_kg, hint: "Enter less to clear only part. The rest stays in Quarantine." },
        ...packing,
        { name: "toSubLocationId", label: "Put in", type: "select", initial: s.sub_location_id, options: data.places!.filter((b) => b.godown_id === s.godown_id).map((b) => ({ value: b.id, label: `${b.godown_name} / ${b.name}` })) },
        { name: "note", label: "Test note", optional: true },
      ],
      body: (v) => ({ ...v, locationId: s.location_id, decision: "clear" }),
    });
  const hold = (s: Row) =>
    open({
      title: "Keep on hold", about: about(s), action: "store/qc-decide", button: "Hold", done: `Lot ${s.lot_no} stays on hold`, fields: [{ name: "note", label: "Why" }],
      body: (v) => ({ ...v, locationId: s.location_id, decision: "hold" }),
    });
  const reject = (s: Row) =>
    open({
      title: "Reject and return to supplier", about: about(s), action: "store/qc-decide", button: "Reject", danger: true, done: `Rejected from lot ${s.lot_no}`,
      fields: [{ name: "kg", label: "Kg rejected", type: "kg" }, ...packing, { name: "note", label: "Why" }],
      body: (v) => ({ ...v, locationId: s.location_id, decision: "reject" }),
    });
  return (
    <>
      <Panel title="In Quarantine" note={me.can_release_qc ? "None of this counts as free stock until you decide." : "None of this counts as free stock. Someone who decides for QC must clear it."}>
        <Table head={["Material", "From", "Place", { n: "Kg" }, { n: "Waiting" }, "On hold because", ""]} empty="Nothing is waiting for QC.">
          {data["qc-waiting"]!.map((s) => (
            <tr key={s.location_id}>
              <td><span className="font-medium">{s.item_name}</span><LotLink lot={s.lot_no} go={go} />{s.supplier_batch_no && <span className="text-xs text-soft">Batch {s.supplier_batch_no}</span>}</td>
              <td>{s.supplier ?? "Opening stock"}{s.grn_no && <span className="block text-xs text-soft">{s.grn_no}</span>}</td>
              <td className="whitespace-nowrap">{s.godown_name} / {s.sub_location_name}</td>
              <td className="num font-semibold">{kg(s.qty_kg)}</td>
              <td className="num">{days(s.age_days)}</td>
              <td>{s.held_note ? <>{s.held_note}<span className="block text-xs text-soft">{s.held_by}</span></> : <span className="text-soft">{s.lab_no ? "" : "Not tested yet"}</span>}
                {s.lab_no && <a href={`/lab/requests?record=${s.lab_no}`} className="block whitespace-nowrap text-brand hover:underline">{s.lab_no}: {LAB_SAYS[s.lab_status as string] ?? "with the Lab"}</a>}</td>
              <td>
                {me.can_release_qc && (
                  <div className="flex justify-end gap-1.5">
                    {(!s.lab_no || ["passed", "released"].includes(s.lab_status)) && <Button small tone="main" onClick={() => clear(s)}>Clear</Button>}
                    <Button small onClick={() => hold(s)}>Hold</Button>
                    <Button small tone="danger" onClick={() => reject(s)}>Reject</Button>
                  </div>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      <Panel title="Decisions" note="The last 100. To undo one, reverse its movement on the Movements screen.">
        <Table head={["When", "Material", "Decision", { n: "Kg" }, "Note", "By"]} empty="No decisions yet.">
          {data["qc-decisions"]!.map((d) => (
            <tr key={d.id} className={d.is_reversed ? "text-soft" : ""}>
              <td className="whitespace-nowrap">{time(d.decided_at)}</td>
              <td>{d.item_name}<LotLink lot={d.lot_no} go={go} /></td>
              <td>{d.is_reversed ? <Badge>Reversed</Badge> : <Badge tone={d.decision === "clear" ? "good" : d.decision === "hold" ? "warn" : "bad"}>{{ clear: "Cleared", hold: "On hold", reject: "Rejected" }[d.decision as "clear"]}</Badge>}</td>
              <td className="num">{kg(d.kg)}</td>
              <td>{d.note}</td>
              <td className="whitespace-nowrap">{d.decided_by}</td>
            </tr>
          ))}
        </Table>
      </Panel>
    </>
  );
}

// --------------------------------------------------------- opening balance

const columns = ["item_code", "pool", "lot_no", "godown_code", "bay_code", "kg", "bags", "loose_kg", "cost", "origin_date", "supplier_batch_no"] as const;
const headings = ["Item code", "Pool", "Lot no.", "Godown code", "Bay code", "Kg", "Bags", "Loose kg", "Cost per kg", "Origin date", "Supplier batch"];

/** Rows copied from a spreadsheet: one line each, cells separated by tabs. */
function readPaste(text: string) {
  const rows = text.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split("\t").map((c) => c.trim()));
  if (rows[0]?.[0]?.toLowerCase().startsWith("item")) rows.shift();
  return rows.map((cells, n) => {
    if (cells.length < 10) throw new ApiError(`Row ${n + 1} has ${cells.length} columns; it needs at least 10. Copy the cells straight from the spreadsheet.`, "INPUT");
    const r = Object.fromEntries(columns.map((c, i) => [c, cells[i] ?? ""])) as Record<(typeof columns)[number], string>;
    for (const c of ["kg", "bags", "loose_kg", "cost"] as const) r[c] = r[c].replaceAll(",", "");
    // Indian spreadsheets write day first: 05-01-2026 is 5 January.
    const d = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(r.origin_date);
    if (d) r.origin_date = `${d[3]}-${d[2]!.padStart(2, "0")}-${d[1]!.padStart(2, "0")}`;
    return r;
  });
}

export function Opening({ data, open }: ScreenProps) {
  const { me } = useMe();
  const s = data["opening-status"]![0]!;
  const draft = s.status === "draft";
  const lastLot = String(s.last_lot_no).padStart(5, "0");
  const add = () =>
    open({
      title: "Add opening stock", wide: true, action: "store/add-opening-lines", button: "Add to draft", done: "Added to the draft",
      about: <>Copy the rows from your spreadsheet and paste them here, with these columns in this order: {headings.join(", ")}. Leave Lot no. empty to have one given. If any row is wrong, none are added.</>,
      fields: [{ name: "rows", label: "Rows", type: "paste" }],
      body: (v) => ({ lines: readPaste(v.rows!) }),
    });
  const lastNo = () =>
    open({
      title: "Last lot number used", about: "The last production lot number in the paper records. The first work order in this system gets the next one.", action: "store/set-last-lot-no", button: "Save", done: "Last lot number saved",
      fields: [{ name: "lastLotNo", label: "Lot number", initial: lastLot }], body: (v) => v,
    });
  const approve = () =>
    open({
      title: "Approve the opening balance", action: "store/approve-opening-balance", button: "Approve and lock", done: "Opening balance approved and locked",
      about: <><b className="text-ink">{s.line_count} lines, {kg(s.total_kg)} kg, {rupees(s.total_value)}</b> will become stock. This can be done once only. After it, mistakes are fixed with corrections.</>,
      fields: [], body: () => ({}),
    });
  const remove = (l: Row) =>
    open({ title: "Remove this line", about: `${l.item_name}, ${kg(l.kg)} kg`, action: "store/remove-opening-line", button: "Remove", danger: true, done: "Line removed from the draft", fields: [], body: () => ({ lineId: l.id }) });
  return (
    <Panel
      note={draft
        ? `Draft: ${s.line_count} lines, ${kg(s.total_kg)} kg, ${rupees(s.total_value)}. It is not in stock until Management approves it. Last lot number used: ${lastLot}.`
        : `Approved by ${s.approved_by}, ${time(s.approved_at)}. Locked for good.`}
      action={draft && me.is_head && <>
        {me.is_management && <Button onClick={lastNo}>Last lot number</Button>}
        <Button onClick={add}><Plus size={16} aria-hidden />Add stock</Button>
        {me.is_management && <Button tone="main" disabled={s.line_count === 0} onClick={approve}>Approve and lock</Button>}
      </>}
    >
      <Table head={["Item", "Pool", "Lot", "Place", { n: "Kg" }, { n: "Bags" }, { n: "Cost per kg" }, "Origin date", "Entered by", ""]} empty="No lines yet. Choose Add stock to paste them from a spreadsheet.">
        {data["opening-lines"]!.map((l) => (
          <tr key={l.id}>
            <td><span className="font-medium">{l.item_name}</span><span className="block text-xs text-soft">{l.item_code}{l.supplier_batch_no && ` · batch ${l.supplier_batch_no}`}</span></td>
            <td>{data.pools!.find((p) => p.code === l.pool)?.name}</td>
            <td>{l.lot_no ?? <span className="text-soft">Given on approval</span>}</td>
            <td className="whitespace-nowrap">{l.godown_name} / {l.bay}</td>
            <td className="num font-semibold">{kg(l.kg)}</td>
            <td className="num">{l.bag_count}</td>
            <td className="num">{rupees(l.cost_per_kg)}</td>
            <td className="whitespace-nowrap">{day(l.origin_date)}</td>
            <td className="whitespace-nowrap">{l.entered_by}</td>
            <td className="text-right">{draft && me.is_head && <Button small tone="danger" onClick={() => remove(l)}>Remove</Button>}</td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}
