"use client";
// The Sales module, from Ray Colors' dispatch design: the Sales Orders tab, and each dispatch
// planned by Sales, loaded by Dispatch, invoiced by Accounts and let out at the gate by Security.
import { ArrowLeftRight, Ban, Pencil, Plus, Printer } from "lucide-react";
import { useState } from "react";
import { ApiError, day, isOneOf, isZero, keeps, kg, time, type Person, type Row } from "../../shared/lib";
import { ModulePage, useStart, type Screen, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, More, Panel, Table, useFind, type Field } from "../../shared/ui";
import { guards, invoices } from "../registry";
import { picked, PickTable } from "../store/common";

const sells = (p: Person) => isOneOf(p, "SALES_HEAD", "SALES");
const today = () => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
const inDays = (d: number) => new Date(Date.now() + 5.5 * 36e5 + d * 864e5).toISOString().slice(0, 10);

const STATUS: Record<string, { label: string; tone: "plain" | "good" | "warn" | "bad" }> = {
  planned: { label: "To load", tone: "warn" }, loaded: { label: "To invoice", tone: "warn" }, invoiced: { label: "At the gate", tone: "warn" },
  gone: { label: "Gone", tone: "good" }, cancelled: { label: "Cancelled", tone: "plain" },
};
const GatePass = ({ d }: { d: Row }) =>
  ["invoiced", "gone"].includes(d.status)
    ? <a href={`/sales/gate-pass/${d.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-medium whitespace-nowrap text-brand hover:underline"><Printer size={15} aria-hidden />Gate pass</a>
    : null;

function Alerts({ rows }: { rows: Row[] }) {
  if (rows.length === 0) return null;
  return (
    <Panel title="Needs attention">
      <ul className="divide-y divide-line">
        {rows.map((a) => <li key={`${a.kind}${a.ref}`} className="flex justify-between gap-4 px-5 py-3"><span>{a.message}</span><span className="font-medium whitespace-nowrap">{a.ref}</span></li>)}
      </ul>
    </Panel>
  );
}

// ------------------------------------------------------------------ orders

function Orders({ data, open, go }: ScreenProps) {
  const { me } = useMe();
  const [all, setAll] = useState(false);
  const shown = data.orders!.filter((o) => all || o.status === "open");
  const [rows, find] = useFind(shown, ["so_no", "party", "item_name", "item_code", "po_no", "remarks"], "Find party, product, SO or PO");
  const units = data.units!.map((u) => ({ value: u.id as string, label: u.godown_name as string }));

  const create = () =>
    open({
      title: "New sales order", about: "One product per order, as one row of the Sales Orders sheet. Prices stay in your accounting software.",
      action: "sales/create-order", button: "Book order", done: "Order booked",
      fields: [
        { name: "partyId", label: "Party", type: "select", options: data.parties!.map((p) => ({ value: p.id, label: p.city ? `${p.name} · ${p.city}` : p.name })), hint: "A new party is added on Sales → Parties." },
        { name: "itemId", label: "Product", type: "select", options: data.products!.map((i) => ({ value: i.id, label: `${i.item_code} · ${i.item_name}` })) },
        { name: "qtyKg", label: "Quantity, kg", type: "kg" },
        { name: "poNo", label: "Party's PO no.", optional: true }, { name: "poDate", label: "PO date", type: "date", optional: true },
        { name: "dispatchBy", label: "Dispatch by", type: "date", optional: true, initial: inDays(7), hint: "Past this date with a balance, the order shows as late." },
        { name: "transporter", label: "Preferred transporter", optional: true },
        { name: "terms", label: "Transportation terms", optional: true, hint: "For example To pay, Paid, Ex-works." },
        { name: "remarks", label: "Remarks / application", type: "note", optional: true },
      ],
      body: (v) => v,
    });

  const plan = (o: Row) =>
    open({
      title: `Plan a dispatch on ${o.so_no}`,
      about: <>{o.party}: {kg(o.to_plan_kg)} kg of {o.item_name} is left to plan. {kg(o.free_fg_kg)} kg is free in FG. The kg is reserved for this dispatch.</>,
      action: "sales/plan-dispatch", button: "Plan", done: "Planned. Dispatch can load it now",
      fields: [
        { name: "godownId", label: "From unit", type: "select", options: units },
        { name: "kg", label: "Kg", type: "kg", initial: o.to_plan_kg },
        { name: "plannedDate", label: "Goes on", type: "date", initial: today() },
        { name: "transporter", label: "Transporter", optional: true, initial: o.preferred_transporter ?? "" },
        { name: "note", label: "Note for Dispatch", optional: true },
      ],
      body: (v) => ({ ...v, orderId: o.id }),
    });

  const adjust = (o: Row) =>
    open({
      title: `Change the quantity of ${o.so_no}`, about: `Ordered ${kg(o.ordered_kg)} kg; ${kg(o.dispatched_kg)} kg dispatched, ${kg(o.planned_kg)} kg planned.`,
      action: "sales/adjust-order", button: "Save", done: "Quantity changed",
      fields: [{ name: "kg", label: "Kg to add", hint: "A minus figure takes kg off, for example -200." }, { name: "reason", label: "Reason" }],
      body: (v) => ({ ...v, orderId: o.id }),
    });

  const close = (o: Row) =>
    open({
      title: `Close ${o.so_no}`, danger: true, about: `${kg(o.balance_kg)} kg will not be dispatched.`,
      action: "sales/close-order", button: "Close order", done: `${o.so_no} closed`,
      fields: [{ name: "reason", label: "Reason", type: "note" }],
      body: (v) => ({ ...v, orderId: o.id }),
    });

  useStart({ order: sells(me) && create });
  return (
    <>
      <Alerts rows={data["sales-alerts"]!.filter((a) => a.kind === "order_late")} />
      <Panel action={<>
        {find}
        <Button onClick={() => setAll(!all)}>{all ? "Only open orders" : "Show closed too"}</Button>
        {sells(me) && <Button tone="main" onClick={create}><Plus size={16} aria-hidden />New order</Button>}
      </>}>
        <Table head={["Order", "Party", "Product", { n: "Ordered" }, { n: "Dispatched" }, { n: "Balance" }, { n: "Planned" }, "Dispatch by", ""]} empty={data.orders!.length ? "Nothing matches." : "No sales orders yet."}>
          {rows.map((o) => {
            const menu = isOneOf(me, "SALES_HEAD") && o.status === "open"
              ? [{ label: "Change quantity", icon: Pencil, onClick: () => adjust(o) }, { label: "Close the order", icon: Ban, onClick: () => close(o) }] : [];
            return (
              <tr key={o.id} className={o.status === "open" ? "" : "text-soft"}>
                <td className="font-medium whitespace-nowrap">{o.so_no}<span className="block text-xs font-normal text-soft">{day(o.order_date)} · {o.booked_by}</span>{o.po_no && <span className="block text-xs font-normal text-soft">PO {o.po_no}</span>}</td>
                <td className="min-w-36">{o.party}{o.remarks && <span className="block text-xs text-soft">{o.remarks}</span>}
                  {(o.preferred_transporter || o.transport_terms) && <span className="block text-xs text-soft">{[o.preferred_transporter, o.transport_terms].filter(Boolean).join(" · ")}</span>}</td>
                <td className="min-w-36">{o.item_name}<span className="block text-xs text-soft">{kg(o.free_fg_kg)} kg free in FG</span></td>
                <td className="num">{kg(o.ordered_kg)}{!isZero(o.adjusted_kg) && <span className="block text-xs text-soft">{o.adjusted_kg.startsWith("-") ? "" : "+"}{kg(o.adjusted_kg)} changed</span>}</td>
                <td className="num">{isZero(o.dispatched_kg) ? "–" : kg(o.dispatched_kg)}{o.last_dispatch_at && <span className="block text-xs text-soft">last {time(o.last_dispatch_at)}</span>}</td>
                <td className="num font-semibold">{o.status === "open" ? kg(o.balance_kg) : <Badge tone={o.close_reason === "Fully dispatched" ? "good" : "plain"}>{o.close_reason === "Fully dispatched" ? "Done" : "Closed"}</Badge>}</td>
                <td className="num">{isZero(o.planned_kg) ? "" : <button type="button" className="text-brand hover:underline" onClick={() => go("Dispatches", o.so_no)}>{kg(o.planned_kg)}</button>}</td>
                <td className="whitespace-nowrap">{day(o.dispatch_by)}{o.status === "open" && o.days_over > 0 && !isZero(o.balance_kg) && <span className="block"><Badge tone="bad">{o.days_over} days late</Badge></span>}
                  {o.close_reason && o.close_reason !== "Fully dispatched" && <span className="block text-xs text-soft">{o.close_reason}</span>}</td>
                <td>
                  <div className="flex items-center justify-end gap-2">
                    {sells(me) && o.status === "open" && !isZero(o.to_plan_kg) && <Button small tone="main" onClick={() => plan(o)}>Plan dispatch</Button>}
                    {menu.length > 0 && <More of={o.so_no} items={menu} />}
                  </div>
                </td>
              </tr>
            );
          })}
        </Table>
      </Panel>
    </>
  );
}

// -------------------------------------------------------------- dispatches

function useDispatchActions({ data, open }: ScreenProps) {
  const load = (d: Row) => {
    const here = data["fg-stock"]!.filter((s) => s.item_id === d.item_id && s.godown_id === d.godown_id);
    open({
      title: `Load ${d.dispatch_no}`, wide: true,
      about: <>{kg(d.planned_kg)} kg of {d.item_name} for {d.party}, from {d.unit}. Oldest lots are listed first. {d.note && <b>Note: {d.note}</b>}</>,
      action: "sales/load-dispatch", button: "Loaded", done: "Loaded. The stock has left Store; Accounts can invoice it",
      fields: [
        { name: "vehicleNo", label: "Vehicle no." }, { name: "driverName", label: "Driver", optional: true },
        { name: "driverPhone", label: "Driver's mobile", optional: true }, { name: "lrNo", label: "LR no.", optional: true },
      ],
      extra: (v, set) => <PickTable rows={here} values={v} set={set} empty={`No ${d.item_name} in FG at ${d.unit}. Change the unit if it is kept elsewhere.`} />,
      body: (v) => {
        const lines = picked(v);
        if (lines.length === 0) throw new ApiError("Enter the kg taken from at least one lot", "INPUT");
        return { dispatchId: d.id, vehicleNo: v.vehicleNo, driverName: v.driverName, driverPhone: v.driverPhone, lrNo: v.lrNo,
          lines: lines.map((l) => ({ locationId: l.location_id, kg: l.kg, bags: l.bags })) };
      },
    });
  };
  const invoice = (d: Row) =>
    open({
      title: `Invoice ${d.dispatch_no}`, about: `${kg(d.loaded_kg)} kg of ${d.item_name} (${d.loaded_bags} bags) loaded on ${d.vehicle_no} for ${d.party}. Enter the invoice made in your accounting software. If one invoice covers several products on this vehicle, enter the same number on each dispatch.`,
      action: "sales/invoice-dispatch", button: "Save invoice", done: "Invoiced. The gate pass can be printed",
      fields: [
        { name: "invoiceNo", label: "Invoice no." }, { name: "invoiceDate", label: "Invoice date", type: "date", initial: today() },
        { name: "ewayBillNo", label: "E-way bill no.", optional: true },
      ],
      body: (v) => ({ ...v, dispatchId: d.id }),
    });
  const letOut = (d: Row) =>
    open({
      title: `Let out ${d.vehicle_no}`, about: `${d.dispatch_no}, invoice ${d.invoice_no}: ${kg(d.loaded_kg)} kg in ${d.loaded_bags} bags of ${d.item_name} for ${d.party}. Check the bags and the vehicle number.`,
      action: "sales/let-out", button: "Let out", done: "The vehicle has left",
      fields: [{ name: "vehicleNo", label: "Vehicle no. at the gate", hint: "Type it from the vehicle. It must match what was loaded." }, { name: "note", label: "Note", optional: true, hint: "For example seal no." }],
      body: (v) => ({ ...v, dispatchId: d.id }),
    });
  const cancel = (d: Row) =>
    open({
      title: `Cancel ${d.dispatch_no}`, danger: true, about: `The ${kg(d.planned_kg)} kg reserved for it is let go.`,
      action: "sales/cancel-dispatch", button: "Cancel dispatch", done: `${d.dispatch_no} cancelled`,
      fields: [{ name: "reason", label: "Reason" }], body: (v) => ({ ...v, dispatchId: d.id }),
    });
  const changeUnit = (d: Row) =>
    open({
      title: `Change the unit of ${d.dispatch_no}`, about: `It is planned from ${d.unit}. ${kg(d.planned_kg)} kg of ${d.item_name} stays reserved.`,
      action: "sales/change-unit", button: "Change unit", done: "Unit changed",
      fields: [
        { name: "godownId", label: "Load it from", type: "select", options: data.units!.filter((u) => u.id !== d.godown_id).map((u) => ({ value: u.id, label: u.godown_name })) },
        { name: "reason", label: "Reason", hint: "For example the stock is there." },
      ],
      body: (v) => ({ ...v, dispatchId: d.id }),
    });
  return { load, invoice, letOut, cancel, changeUnit };
}

function Actions({ d, me, act }: { d: Row; me: Person; act: ReturnType<typeof useDispatchActions> }) {
  return (
    <div className="flex items-center justify-end gap-2">
      <GatePass d={d} />
      {d.status === "planned" && keeps(me, "FG") && <Button small tone="main" onClick={() => act.load(d)}>Load</Button>}
      {d.status === "planned" && isOneOf(me, "SALES_HEAD", "SALES", "DISPATCH") && (
        <More of={d.dispatch_no} items={[
          { label: "Change unit", icon: ArrowLeftRight, onClick: () => act.changeUnit(d) },
          ...(sells(me) ? [{ label: "Cancel dispatch", icon: Ban, onClick: () => act.cancel(d) }] : []),
        ]} />
      )}
      {d.status === "loaded" && invoices(me) && <Button small tone="main" onClick={() => act.invoice(d)}>Invoice</Button>}
      {d.status === "invoiced" && guards(me, d.has_guard) && <Button small tone="main" onClick={() => act.letOut(d)}>Let out</Button>}
    </div>
  );
}

function Dispatches(props: ScreenProps) {
  const { data, record } = props;
  const { me } = useMe();
  const act = useDispatchActions(props);
  const [all, setAll] = useState(!!record);
  const shown = data.dispatches!.filter((d) => all || !["gone", "cancelled"].includes(d.status));
  const [rows, find] = useFind(shown, ["dispatch_no", "so_no", "party", "item_name", "vehicle_no", "invoice_no", "unit"], "Find party, vehicle, invoice or no.");
  const list = record ? rows.filter((d) => d.so_no === record) : rows;
  const lines = data["dispatch-lines"]!;
  return (
    <>
      <Alerts rows={data["sales-alerts"]!.filter((a) => a.kind !== "order_late")} />
      <Panel note={record ? `Only ${record}.` : "Sales plans, Dispatch loads, Accounts, Dispatch or Sales enters the invoice, Security lets the vehicle out."}
        action={<>{find}<Button onClick={() => setAll(!all)}>{all ? "Only what is still to go" : "Show gone and cancelled"}</Button></>}>
        <Table head={["Dispatch", "Party and order", "Product", "From", { n: "Planned" }, { n: "Loaded" }, "Vehicle and invoice", "Stage", ""]} empty={data.dispatches!.length ? "Nothing matches." : "No dispatches yet. Plan one from Sales orders."}>
          {list.map((d) => (
            <tr key={d.id} className={d.status === "cancelled" ? "text-soft" : ""}>
              <td className="font-medium whitespace-nowrap">{d.dispatch_no}<span className="block text-xs font-normal text-soft">For {day(d.planned_date)} · {d.planned_by}</span>
                {d.status === "planned" && d.days_over > 0 && <Badge tone="bad">{d.days_over} days late</Badge>}</td>
              <td className="min-w-36">{d.party}<span className="block text-xs text-soft">{d.so_no}{d.transporter && ` · ${d.transporter}`}</span>{d.note && <span className="block text-xs text-soft">{d.note}</span>}</td>
              <td className="min-w-44">{d.item_name}
                {lines.filter((l) => l.dispatch_id === d.id && !l.is_reversed).map((l) => <span key={l.id} className="block text-xs text-soft">Lot {l.lot_no}: {kg(l.kg)} kg, {l.bags} bags</span>)}</td>
              <td className="whitespace-nowrap">{d.unit}</td>
              <td className="num">{kg(d.planned_kg)}</td>
              <td className="num font-semibold">{isZero(d.loaded_kg) ? "–" : kg(d.loaded_kg)}{!isZero(d.loaded_kg) && <span className="block text-xs font-normal text-soft">{d.loaded_bags} bags</span>}</td>
              <td className="whitespace-nowrap">{d.vehicle_no ?? <span className="text-soft">–</span>}{d.driver_name && <span className="block text-xs text-soft">{d.driver_name} {d.driver_phone}</span>}
                {d.invoice_no && <span className="block text-xs">Inv. {d.invoice_no}, {day(d.invoice_date)}</span>}</td>
              <td><Badge tone={STATUS[d.status]!.tone}>{STATUS[d.status]!.label}</Badge>
                {d.gone_at && <span className="block text-xs text-soft">{d.gate_pass_no}, {time(d.gone_at)}</span>}
                {d.cancel_reason && <span className="block text-xs text-soft">{d.cancel_reason}</span>}</td>
              <td><Actions d={d} me={me} act={act} /></td>
            </tr>
          ))}
        </Table>
      </Panel>
    </>
  );
}

// The gate, for Security: what may leave, and what left today.
function Gate(props: ScreenProps) {
  const { data } = props;
  const { me } = useMe();
  const act = useDispatchActions(props);
  const waiting = data.dispatches!.filter((d) => d.status === "invoiced");
  const gone = data.dispatches!.filter((d) => d.status === "gone" && d.gone_at && new Date(d.gone_at).toDateString() === new Date().toDateString());
  const row = (d: Row) => (
    <tr key={d.id}>
      <td className="text-lg font-semibold whitespace-nowrap">{d.vehicle_no}<span className="block text-xs font-normal text-soft">{d.driver_name} {d.driver_phone}</span></td>
      <td>{d.party}<span className="block text-xs text-soft">{d.dispatch_no} · Inv. {d.invoice_no}</span></td>
      <td>{d.item_name}<span className="block text-xs text-soft">From {d.unit}</span></td>
      <td className="num font-semibold">{d.loaded_bags} bags<span className="block text-xs font-normal text-soft">{kg(d.loaded_kg)} kg</span></td>
      <td>{d.gone_at ? <>{d.gate_pass_no}<span className="block text-xs text-soft">{time(d.gone_at)} · {d.let_out_by}</span></> : null}</td>
      <td><Actions d={d} me={me} act={act} /></td>
    </tr>
  );
  return (
    <>
      <Panel title="May leave" note="Only an invoiced vehicle may go out. Check the bag count and the vehicle number against the gate pass.">
        <Table head={["Vehicle", "Party", "Material", { n: "Bags" }, "", ""]} empty="No vehicle is waiting to leave.">{waiting.map(row)}</Table>
      </Panel>
      <Panel title="Left today">
        <Table head={["Vehicle", "Party", "Material", { n: "Bags" }, "Gate pass", ""]} empty="Nothing has left today.">{gone.map(row)}</Table>
      </Panel>
    </>
  );
}

// ----------------------------------------------------------------- parties

function Parties({ data, open }: ScreenProps) {
  const { me } = useMe();
  const [rows, find] = useFind(data["all-parties"]!, ["name", "city", "state", "gstin"], "Find a party");
  const fields = (p?: Row): Field[] => [
    { name: "name", label: "Name", initial: p?.name },
    { name: "gstin", label: "GSTIN", optional: true, initial: p?.gstin ?? "", hint: "15 letters and digits. Leave empty if unregistered." },
    { name: "state", label: "State", initial: p?.state ?? "Gujarat" }, { name: "city", label: "City", optional: true, initial: p?.city ?? "" },
    { name: "contactName", label: "Contact person", optional: true, initial: p?.contact_name ?? "" }, { name: "phone", label: "Phone", optional: true, initial: p?.phone ?? "" },
  ];
  const add = () => open({ title: "New party", action: "sales/add-party", button: "Add", done: "Party added", fields: fields(), body: (v) => v });
  const edit = (p: Row) => open({
    title: `Change ${p.name}`, action: "sales/edit-party", button: "Save", done: "Party saved",
    fields: [...fields(p), { name: "active", label: "In use", type: "select", initial: String(p.is_active), options: [{ value: "true", label: "Yes" }, { value: "false", label: "No, switched off" }] }],
    body: (v) => ({ ...v, active: v.active === "true", id: p.id }),
  });
  useStart({ party: sells(me) && add });
  return (
    <Panel action={<>{find}{sells(me) && <Button tone="main" onClick={add}><Plus size={16} aria-hidden />New party</Button>}</>}>
      <Table head={["Party", "GSTIN", "City and state", "Contact", { n: "Open orders" }, ""]} empty={data["all-parties"]!.length ? "Nothing matches." : "No parties yet."}>
        {rows.map((p) => (
          <tr key={p.id} className={p.is_active ? "" : "text-soft"}>
            <td className="font-medium">{p.name}{!p.is_active && <span className="ml-2"><Badge>Switched off</Badge></span>}</td>
            <td className="whitespace-nowrap">{p.gstin ?? <span className="text-soft">Unregistered</span>}</td>
            <td>{[p.city, p.state].filter(Boolean).join(", ")}</td>
            <td>{p.contact_name}{p.phone && <span className="block text-xs text-soft">{p.phone}</span>}</td>
            <td className="num">{p.open_orders}<span className="block text-xs text-soft">of {p.orders}</span></td>
            <td className="text-right">{sells(me) && <Button small onClick={() => edit(p)}>Change</Button>}</td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}

const s = (...names: string[]) => names.map((n) => `sales/${n}`);
const screens: Screen[] = [
  { name: "Sales orders", Component: Orders, lists: s("orders", "parties", "products", "units", "sales-alerts") },
  { name: "Dispatches", Component: Dispatches, lists: s("dispatches", "dispatch-lines", "fg-stock", "units", "sales-alerts") },
  { name: "Gate", Component: Gate, lists: s("dispatches", "fg-stock") },
  { name: "Parties", Component: Parties, lists: s("all-parties") },
];

export function SalesModule() {
  return <ModulePage code="sales" screens={screens} />;
}
