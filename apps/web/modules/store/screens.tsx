"use client";
import { ArrowLeftRight, Move, Plus, Printer, Scale, Tag } from "lucide-react";
import { useState } from "react";
import { day, days, isNegative, isZero, keeps, kg, rupees, time, type Row } from "../../shared/lib";
import { useStart, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, Modal, More, Panel, Table, useFind, type Values } from "../../shared/ui";
import { bayOptions, packing, picked, PickTable, reason, spot } from "./common";
import { LotLink } from "./entry";

// ------------------------------------------------------------------- stock

export function Stock({ data, open, go, record }: ScreenProps) {
  const { me } = useMe();
  const [pool, setPool] = useState(data.pools!.some((p) => p.code === record) ? record! : me.pools_handled.includes("RM") ? "RM" : (me.pools_handled[0] ?? "RM"));
  const [godown, setGodown] = useState("");
  const [drill, setDrill] = useState<Row>();
  const poolName = data.pools!.find((p) => p.code === pool)?.name;
  const rows = data.stock!.filter((s) => s.pool === pool && (!godown || s.godown_id === godown));
  const [found, find] = useFind(rows, ["item_name", "item_code", "lot_no", "supplier_batch_no", "godown_name", "sub_location_name", "tags"], "Find item, lot or bay");
  const mine = keeps(me, pool);
  const items = data["item-stock"]!.filter((i) => i.pool === pool);
  const godowns = [...new Map(data.places!.map((b) => [b.godown_id, b.godown_name])).entries()];
  const openOrders = data["work-orders"]!.filter((w) => w.status === "open");
  const canIssue = pool !== "QUARANTINE" && pool !== "SCRAP";
  const exits = data.routes!.filter((r) => r.from_place === pool);
  const home = (t: string) => (t === "FG" ? "FG" : t === "CHIP" ? "CHIPS" : "RM");
  const low = new Set(data.reorder!.filter((r) => r.needs_reorder && home(r.item_type) === pool).map((r) => r.item_id));

  const about = (s: Row) => (
    <>
      {s.item_name}, lot {s.lot_no}, at {spot(s)}. The book shows <b className="text-ink">{kg(s.qty_kg)} kg</b> in {s.bag_count} bags.
    </>
  );

  const issue = (s: Row) =>
    open({
      title: "Issue to a work order", about: about(s), action: "store/issue-materials", button: "Issue", done: `Issued from lot ${s.lot_no}`,
      fields: [
        { name: "workOrderId", label: "Work order", type: "select", options: openOrders.map((w) => ({ value: w.id, label: `${w.wo_no} · ${w.product}` })) },
        { name: "kg", label: "Kg", type: "kg" }, ...packing, reason,
      ],
      body: ({ kg: weight, bags, ...v }) => ({ ...v, lines: [{ location_id: s.location_id, kg: weight, bags }] }),
    });

  const move = (s: Row) => {
    const bays = data.places!.filter((b) => b.godown_id === s.godown_id);
    const label = (r: Row) => (r.to_place === pool ? "Another bay in this godown" : r.doc_type === "purchase_return" ? "Return to supplier" : r.name);
    open({
      title: "Move or send out", about: about(s), action: "store/post-movement", button: "Post movement", done: `Movement posted for lot ${s.lot_no}`,
      fields: [
        { name: "route", label: "Goes to", type: "select", options: exits.map((r) => ({ value: `${r.to_place}|${r.doc_type}|${r.is_pool}`, label: label(r) })) },
        { name: "bay", label: "Bay", type: "select", options: bays.map((b) => ({ value: b.id, label: b.name })), hint: "Used only when the material stays in this godown." },
        { name: "kg", label: "Kg", type: "kg" }, ...packing,
        { name: "docRef", label: "Invoice, DC or trial no.", optional: true, hint: "Needed for a dispatch, a sample, or a trial / R&D run." },
        reason,
      ],
      body: ({ route, bay, ...v }) => {
        const [toPlace, docType, isPool] = route!.split("|");
        return { ...v, locationId: s.location_id, toPlace, docType, toSubLocationId: isPool === "true" ? bay : null };
      },
    });
  };

  const transfer = (s: Row) =>
    open({
      title: "Send to another godown", about: about(s), action: "store/send-transfer", button: "Send", done: "Sent. It is now in transit until received",
      fields: [
        { name: "dest", label: "To", type: "select", options: data.places!.filter((b) => b.godown_id !== s.godown_id).map((b) => ({ value: `${b.godown_id}|${b.id}`, label: `${b.godown_name} / ${b.name}` })) },
        { name: "kg", label: "Kg", type: "kg" }, ...packing, { name: "vehicleNo", label: "Vehicle no.", optional: true }, reason,
      ],
      body: ({ dest, vehicleNo, reason: why, kg: weight, bags }) => {
        const [toGodownId, destSubLocationId] = dest!.split("|");
        return { fromGodownId: s.godown_id, toGodownId, vehicleNo, reason: why, lines: [{ locationId: s.location_id, destSubLocationId, kg: weight, bags }] };
      },
    });

  const differs = (s: Row) =>
    open({
      title: "Physical stock differs", about: about(s), action: "store/raise-correction", button: "Raise correction", done: "Correction raised",
      fields: [
        { name: "actualKg", label: "Kg actually there", type: "kg" },
        { name: "actualBags", label: "Bags actually there", type: "bags", optional: true },
        { name: "finding", label: "What you found" },
      ],
      body: (v) => ({ ...v, lotId: s.lot_id, subLocationId: s.sub_location_id }),
    });

  const tag = (s: Row) => {
    const washing = s.pool === "WASHING";
    open({
      title: washing ? "Mark washing category" : "Mark product", about: <>{about(s)} A tag helps find the lot. It does not limit what it can be used for.</>,
      action: "store/add-lot-tag", button: "Add tag", done: `Lot ${s.lot_no} tagged`,
      fields: [{
        name: "tagValue", label: washing ? "Category" : "Product", type: "select",
        options: washing ? data["washing-categories"]!.map((c) => ({ value: c.category_code, label: c.name })) : data.items!.filter((i) => i.item_type === "FG").map((i) => ({ value: i.item_code, label: i.item_name })),
      }],
      body: (v) => ({ ...v, lotId: s.lot_id, tagType: washing ? "washing_category" : "product" }),
    });
  };

  return (
    <>
      <div role="group" aria-label="Pool" className="grid grid-cols-3 gap-px overflow-hidden rounded-xl border border-line bg-line xl:grid-cols-9">
        {data.pools!.map((p) => (
          <button
            key={p.code} type="button" aria-pressed={p.code === pool} onClick={() => setPool(p.code)}
            className={`flex flex-col justify-start px-3 py-3 text-left focus-visible:-outline-offset-2 ${p.code === pool ? "bg-brand text-white" : "bg-panel hover:bg-brand-soft"}`}
          >
            <span className={`block text-xs ${p.code === pool ? "text-white/85" : "text-soft"}`}>{p.name}</span>
            <span className={`block text-lg font-semibold tabular-nums ${p.code !== pool && isZero(p.total_kg) ? "text-soft" : ""}`}>{kg(p.total_kg)}</span>
            {!isZero(p.in_transit_kg) && <span className={`block text-xs ${p.code === pool ? "text-white/85" : "text-soft"}`}>+{kg(p.in_transit_kg)} in transit</span>}
          </button>
        ))}
      </div>

      <Panel title={`${poolName} by item`} note="Kg in godowns. Select a reserved figure to see what it is held for.">
        <Table head={["Item", { n: "Total" }, { n: "Reserved" }, { n: "Free" }, { n: "In transit" }]} empty={`No ${poolName} stock.`}>
          {items.map((i) => (
            <tr key={i.item_id}>
              <td><span className="font-medium">{i.item_name}</span> <span className="text-soft">{i.item_code}</span>{low.has(i.item_id) && <> <Badge tone="bad">Below minimum</Badge></>}</td>
              <td className="num">{kg(i.total_kg)}</td>
              <td className="num">
                {isZero(i.reserved_kg) ? "0" : (
                  <button type="button" className="font-medium text-brand underline underline-offset-2" onClick={() => setDrill(i)}>{kg(i.reserved_kg)}</button>
                )}
              </td>
              <td className={`num font-semibold ${isNegative(i.free_kg) ? "text-bad" : ""}`}>{kg(i.free_kg)}</td>
              <td className="num text-soft">{kg(i.in_transit_kg)}</td>
            </tr>
          ))}
        </Table>
      </Panel>

      <Panel
        title="Where it is" note={mine ? "One row for each place a lot sits. Non-moving first, then oldest." : `One row for each place a lot sits. Your position does not keep ${poolName}, so you can look but not enter.`}
        action={<>
          {find}
          <select aria-label="Godown" className="rounded-lg border border-line bg-panel px-3 py-2 max-sm:text-base" value={godown} onChange={(e) => setGodown(e.target.value)}>
            <option value="">All godowns</option>
            {godowns.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </>}
      >
        <Table head={["Item and lot", "Place", { n: "Kg" }, { n: "Bags" }, { n: "Age" }, { n: "Cost per kg" }, ""]} empty={rows.length ? "Nothing matches." : "Nothing here."}>
          {found.map((s) => (
            <tr key={s.location_id}>
              <td>
                <span className="font-medium">{s.item_name}</span>
                <LotLink lot={s.lot_no} go={go} />{s.supplier_batch_no && <span className="text-xs text-soft">Batch {s.supplier_batch_no}</span>}
                {(s.non_moving_flag || s.tags) && (
                  <span className="mt-1 flex gap-1">{s.non_moving_flag && <Badge tone="warn">Non-moving</Badge>}{s.tags && <Badge>{s.tags}</Badge>}</span>
                )}
              </td>
              <td className="whitespace-nowrap">{spot(s)}</td>
              <td className="num font-semibold">{kg(s.qty_kg)}</td>
              <td className="num">{s.bag_count}{!isZero(s.loose_kg) && <span className="block text-xs text-soft">{kg(s.loose_kg)} loose</span>}</td>
              <td className="num">{days(s.age_days)}</td>
              <td className="num">{rupees(s.cost_per_kg)}</td>
              <td>
                <div className="flex justify-end gap-1.5">
                  {mine && canIssue && <Button small onClick={() => issue(s)}>Issue</Button>}
                  <More
                    of={`lot ${s.lot_no}`}
                    items={[
                      ...(mine ? [
                        { label: "Move or send out", icon: Move, onClick: () => move(s) }, { label: "Send to another godown", icon: ArrowLeftRight, onClick: () => transfer(s) },
                        { label: "Physical stock differs", icon: Scale, onClick: () => differs(s) },
                      ] : []),
                      ...(me.is_head && (s.pool === "WASHING" || s.pool === "REUSABLE") ? [{ label: "Tag this lot", icon: Tag, onClick: () => tag(s) }] : []),
                    ]}
                  />
                </div>
              </td>
            </tr>
          ))}
        </Table>
      </Panel>

      {drill && (
        <Modal title={`${drill.item_name}: ${kg(drill.reserved_kg)} kg reserved`} onClose={() => setDrill(undefined)}>
          <ul className="my-4 grid gap-3">
            {data.reservations!.filter((r) => r.item_id === drill.item_id && r.pool === pool).map((r) => (
              <li key={r.reservation_id} className="rounded-lg border border-line p-3">
                <div className="flex justify-between gap-3 font-medium"><span>{r.holder_ref}{r.product_name && ` · ${r.product_name}`}</span><span className="num">{kg(r.open_kg)} kg</span></div>
                <p className="text-soft">{r.lot_no && `Lot ${r.lot_no}. `}{r.target_date && `Due ${day(r.target_date)}. `}Reserved by {r.reserved_by_name}, {time(r.reserved_at)}.</p>
              </li>
            ))}
          </ul>
          <div className="flex justify-end"><Button onClick={() => setDrill(undefined)}>Close</Button></div>
        </Modal>
      )}
    </>
  );
}

// ------------------------------------------------------------- work orders

// --------------------------------------------------------------- transfers

export function Transfers({ data, open }: ScreenProps) {
  const { me } = useMe();
  const [rows, find] = useFind(data.transfers!, ["challan_no", "item_name", "lot_no", "from_godown", "to_godown", "vehicle_no"], "Find challan, item or lot");
  const send = () => {
    const godowns = [...new Map(data.places!.map((b) => [b.godown_id as string, b.godown_name as string])).entries()].map(([value, label]) => ({ value, label }));
    const held = data.stock!.filter((s) => keeps(me, s.pool));
    const choices = (v: Values) => held.filter((s) => s.godown_id === v.from && `${s.item_name} ${s.lot_no}`.toLowerCase().includes((v.find ?? "").toLowerCase()) || (s.godown_id === v.from && !!v[`kg:${s.location_id}`]));
    open({
      title: "New transfer", wide: true, action: "store/send-transfer", button: "Send", done: "Sent. It is now in transit until received",
      fields: [
        { name: "from", label: "From", type: "select", options: godowns },
        { name: "to", label: "To unit and bay", type: "select", options: bayOptions(data.places!).reverse(), hint: "The challan goes from one unit to another. The bay is only where the receiving unit puts it." },
        { name: "vehicleNo", label: "Vehicle no.", optional: true }, reason,
        { name: "find", label: "Find item or lot", optional: true },
      ],
      extra: (v, set) => <PickTable rows={choices(v)} values={v} set={set} empty="Nothing matches in that godown." />,
      body: (v) => {
        const here = new Set(data.stock!.filter((s) => s.godown_id === v.from).map((s) => s.location_id));
        return {
          fromGodownId: v.from, toGodownId: data.places!.find((b) => b.id === v.to)!.godown_id, vehicleNo: v.vehicleNo, reason: v.reason,
          lines: picked(v).filter((l) => here.has(l.location_id)).map((l) => ({ locationId: l.location_id, destSubLocationId: v.to, kg: l.kg, bags: l.bags })),
        };
      },
    });
  };
  const receive = (t: Row) =>
    open({
      title: `Receive ${t.challan_no}`, about: `${kg(t.sent_kg)} kg of ${t.item_name} was sent. Enter what actually arrived.`, action: "store/receive-transfer", button: "Receive", done: `${t.challan_no} received`,
      fields: [
        { name: "kg", label: "Kg received", type: "kg" }, { name: "bags", label: "Bags received", type: "bags", optional: true },
        { name: "note", label: "Note", optional: true, hint: "Needed when less arrived than was sent." },
      ],
      body: (v) => ({ ...v, transferId: t.transfer_id, lineId: t.line_id }),
    });
  const sends = me.is_head || me.pools_handled.length > 0;
  useStart({ transfer: sends && send });
  return (
    <Panel action={<>{find}{sends && <Button tone="main" onClick={send}><Plus size={16} aria-hidden />New transfer</Button>}</>}>
      <Table head={["Challan", "Material", "From and to", { n: "Sent" }, { n: "Received" }, { n: "Short" }, "Status", ""]} empty={data.transfers!.length ? "Nothing matches." : "No transfers yet."}>
        {rows.map((t) => (
          <tr key={t.line_id}>
            <td className="font-medium whitespace-nowrap">{t.challan_no}<span className="block text-xs font-normal text-soft">{time(t.sent_at)} · {t.sent_by}</span></td>
            <td className="min-w-40">{t.item_name}<span className="block text-xs text-soft">Lot {t.lot_no}</span></td>
            <td className="whitespace-nowrap">{t.from_godown}<span className="block">to {t.to_godown} / {t.dest_bay}</span></td>
            <td className="num">{kg(t.sent_kg)}</td>
            <td className="num">{kg(t.received_kg)}</td>
            <td className="num">{t.variance_kg && !isZero(t.variance_kg) ? <span className="font-semibold text-bad">{kg(t.variance_kg)}</span> : "–"}{t.variance_note && <span className="block text-xs text-soft">{t.variance_note}</span>}</td>
            <td><Badge tone={t.status === "in_transit" ? "warn" : t.status === "received" ? "good" : "plain"}>{t.status === "in_transit" ? "In transit" : t.status}</Badge></td>
            <td>
              <div className="flex items-center justify-end gap-3">
                <a href={`/store/challan/${t.transfer_id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-medium whitespace-nowrap text-brand hover:underline"><Printer size={15} aria-hidden />Challan</a>
                {t.status === "in_transit" && keeps(me, t.pool) && <Button small tone="main" onClick={() => receive(t)}>Receive</Button>}
              </div>
            </td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}

// ------------------------------------------------------------- corrections

const waiting = (c: Row) => c.status === "pending" || c.status === "head_approved";
export function Corrections({ data, open }: ScreenProps) {
  const { me } = useMe();
  // A head approves what someone else raised; an audit correction then needs Management too.
  const mayApprove = (c: Row) => waiting(c) && c.raised_by_id !== me.id && (c.status === "head_approved" ? me.is_management : me.is_head);
  const mayReject = (c: Row) => waiting(c) && (me.is_head || c.raised_by_id === me.id);
  const approve = (c: Row) =>
    open({
      title: `Approve ${c.correction_no}`, about: `${c.item_name}, lot ${c.lot_no}. ${c.raised_by} found: “${c.finding}”. This changes the stock by ${kg(c.difference_kg)} kg.`,
      action: "store/approve-correction", button: "Approve", done: `${c.correction_no} approved`, fields: [], body: () => ({ correctionId: c.id }),
    });
  const reject = (c: Row) =>
    open({ title: `Reject ${c.correction_no}`, action: "store/reject-correction", button: "Reject", danger: true, done: `${c.correction_no} rejected`, fields: [{ name: "note", label: "Why" }], body: (v) => ({ ...v, correctionId: c.id }) });
  return (
    <Panel>
      <Table head={["Correction", "Material", { n: "Book" }, { n: "Actual" }, { n: "Difference" }, "Found by", "Status", ""]} empty="No corrections yet.">
        {data.corrections!.map((c) => (
          <tr key={c.id}>
            <td className="font-medium whitespace-nowrap">{c.correction_no}</td>
            <td className="min-w-40"><span className="font-medium">{c.item_name}</span><span className="block text-xs text-soft">Lot {c.lot_no}</span><span className="block text-xs text-soft">{c.godown_name} / {c.bay}</span></td>
            <td className="num">{kg(c.book_kg)}</td>
            <td className="num">{kg(c.actual_kg)}</td>
            <td className={`num font-semibold ${isNegative(c.difference_kg) ? "text-bad" : "text-brand"}`}>{isNegative(c.difference_kg) ? "" : "+"}{kg(c.difference_kg)}</td>
            <td className="min-w-48">{c.finding}<span className="block text-xs text-soft">{c.raised_by}, {time(c.raised_at)}</span></td>
            <td>
              <Badge tone={waiting(c) ? "warn" : c.status === "posted" ? "good" : "plain"}>{c.status === "pending" ? "Waiting for a head" : c.status === "head_approved" ? "Waiting for Management" : c.status}</Badge>
              {c.approved_by && <span className="block text-xs text-soft">by {c.approved_by}</span>}
              {c.raised_by_head && c.status === "posted" && <span className="block text-xs text-soft">raised by a head</span>}
            </td>
            <td>{(mayApprove(c) || mayReject(c)) && <div className="flex justify-end gap-1.5">{mayApprove(c) && <Button small tone="main" onClick={() => approve(c)}>Approve</Button>}{mayReject(c) && <Button small tone="danger" onClick={() => reject(c)}>{c.raised_by_id === me.id ? "Withdraw" : "Reject"}</Button>}</div>}</td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}

// --------------------------------------------------------------- movements

export function Movements({ data, open }: ScreenProps) {
  const { me } = useMe();
  const [rows, find] = useFind(data.movements!, ["id", "item_name", "lot_no", "doc_ref", "from_place", "to_place", "from_spot", "to_spot", "reason", "user_name"], "Find item, lot, place or person");
  const reverse = (m: Row) =>
    open({
      title: `Reverse movement ${m.id}`, about: "This posts the exact opposite movement. Both records stay.", action: "store/reverse-movement", button: "Reverse", danger: true,
      done: `Movement ${m.id} reversed`, fields: [reason], body: (v) => ({ ...v, movementId: m.id }),
    });
  return (
    <Panel action={find}>
      <Table head={["When", "Material", "From", "To", { n: "Kg" }, "Reason", "By", ""]} empty={data.movements!.length ? "Nothing matches." : "No movements yet."}>
        {rows.map((m) => (
          <tr key={m.id} className={m.reversed_by ? "text-soft" : ""}>
            <td className="whitespace-nowrap">{time(m.moved_at)}<span className="block text-xs text-soft">No. {m.id}</span></td>
            <td>{m.item_name}<span className="block text-xs text-soft">Lot {m.lot_no}{m.doc_ref && ` · ${m.doc_ref}`}</span></td>
            <td>{m.from_place}{m.from_spot && <span className="block text-xs whitespace-nowrap text-soft">{m.from_spot}</span>}</td>
            <td>{m.to_place}{m.to_spot && <span className="block text-xs whitespace-nowrap text-soft">{m.to_spot}</span>}</td>
            <td className="num font-semibold">{kg(m.qty_kg)}</td>
            <td>{m.reason}</td>
            <td className="whitespace-nowrap">{m.user_name}</td>
            <td className="text-right">
              {m.is_reversal ? <Badge tone="warn">Reverses {m.reverses_movement_id}</Badge> : m.reversed_by ? <Badge>Reversed</Badge> : me.is_head && <Button small onClick={() => reverse(m)}>Reverse</Button>}
            </td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}
