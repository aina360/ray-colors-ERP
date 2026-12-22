"use client";
// Material that leaves and is expected back, from Ray Colors' dispatch design:
// job work (to a job worker for a process, listed in ITC-04) and returnables (with a date to be back by).
// While away it is still their stock, in "Out to come back", and it comes back into the same lot.
import { Download, Factory, PackageOpen } from "lucide-react";
import { useState } from "react";
import { ApiError, day, isZero, keeps, kg, rupees, type Row } from "../../shared/lib";
import { useStart, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, Panel, Table, useFind, type Field, type Values } from "../../shared/ui";
import { bayOptions, packing, picked, PickTable } from "./common";
import { LotLink } from "./entry";

const inAWeek = () => new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);

/** How late it is, or how long is left. */
function Due({ r }: { r: Row }) {
  if (isZero(r.away_kg)) return <>{day(r.expected_back)}</>;
  const over = Number(r.days_over);
  return (
    <>
      {day(r.expected_back)}
      <span className="block">{over > 0 ? <Badge tone="bad">{over} {over === 1 ? "day" : "days"} late</Badge> : over === 0 ? <Badge tone="warn">Due today</Badge> : <span className="text-xs text-soft">{-over} days left</span>}</span>
    </>
  );
}

export function OutAndBack({ data, open, go }: ScreenProps) {
  const { me } = useMe();
  const [all, setAll] = useState(false);
  const shown = data.outwards!.filter((r) => all || !isZero(r.away_kg));
  const [rows, find] = useFind(shown, ["outward_no", "party", "challan_no", "item_name", "item_code", "lot_no", "purpose"], "Find party, challan, item or lot");
  const godowns = [...new Map(data.places!.map((b) => [b.godown_id as string, b.godown_name as string])).entries()].map(([value, label]) => ({ value, label }));
  const held = data.stock!.filter((s) => keeps(me, s.pool) && s.pool !== "QUARANTINE");

  const send = (kind: "job_work" | "returnable") => {
    const jobWork = kind === "job_work";
    const choices = (v: Values) => held.filter((s) => s.godown_id === v.from
      && (`${s.item_name} ${s.lot_no}`.toLowerCase().includes((v.find ?? "").toLowerCase()) || !!v[`kg:${s.location_id}`]));
    const fields: Field[] = [
      jobWork
        ? { name: "jobWorkerId", label: "Job worker", type: "select", options: data["job-workers"]!.map((w) => ({ value: w.id, label: `${w.name} · ${w.state}` })), hint: "A new one is added in Setup, Job workers." }
        : { name: "party", label: "Going to", hint: "Who has it: a lab, a customer trying it, a drum supplier." },
      { name: "purpose", label: jobWork ? "Process" : "Why it is going", hint: jobWork ? "For example pulverising or compounding." : "For example drums to be refilled, or sent for testing." },
      { name: "expectedBack", label: "Should be back by", type: "date", initial: inAWeek() },
      { name: "challanNo", label: "Challan no.", optional: true, hint: "Left empty, the outward number is used." },
      ...(jobWork ? [{ name: "poNo", label: "PO no.", optional: true } as Field, { name: "hsn", label: "HSN code", optional: true, hint: "Printed on ITC-04. The same for every lot below." } as Field] : []),
      { name: "dispatchVia", label: "Dispatch via", optional: true, hint: "Own tempo, transporter, courier, hand." },
      { name: "vehicleNo", label: "Vehicle no.", optional: true },
      { name: "from", label: "From godown", type: "select", options: godowns },
      { name: "find", label: "Find item or lot", optional: true },
    ];
    open({
      title: jobWork ? "Send for job work" : "Send a returnable", wide: true,
      about: "It leaves the bay but stays your stock, under Out to come back, until it is received back into the same lot.",
      action: "store/send-outward", button: "Send", done: "Sent. It shows here until it comes back",
      fields,
      extra: (v, set) => <PickTable rows={choices(v)} values={v} set={set} empty="Nothing you keep in that godown matches." />,
      body: (v) => {
        const here = new Set(held.filter((s) => s.godown_id === v.from).map((s) => s.location_id));
        const lines = picked(v).filter((l) => here.has(l.location_id));
        if (lines.length === 0) throw new ApiError("Enter kg against at least one lot", "INPUT");
        return {
          kind, jobWorkerId: v.jobWorkerId, party: v.party, purpose: v.purpose, expectedBack: v.expectedBack, challanNo: v.challanNo, poNo: v.poNo,
          dispatchVia: v.dispatchVia, vehicleNo: v.vehicleNo,
          lines: lines.map((l) => ({ locationId: l.location_id, kg: l.kg, bags: l.bags, hsn: v.hsn })),
        };
      },
    });
  };

  const receive = (r: Row) =>
    open({
      title: `Receive back on ${r.outward_no}`, about: `${kg(r.away_kg)} kg of ${r.item_name}, lot ${r.lot_no}, is still with ${r.party}. It comes back into the same lot.`,
      action: "store/receive-outward", button: "Receive", done: "Received back",
      fields: [
        { name: "kg", label: "Kg received back", type: "kg", optional: true }, ...packing,
        { name: "subLocationId", label: "Put in", type: "select", options: bayOptions(data.places!) },
        { name: "theirChallanNo", label: "Their challan no.", optional: true },
        { name: "lossKg", label: "Process loss, kg", type: "kg", optional: true, hint: "What was lost in the process and will not come back." },
        { name: "note", label: "Note", optional: true, hint: "Needed when there is a process loss." },
      ],
      body: (v) => ({ ...v, lineId: r.line_id }),
    });

  const close = (r: Row) => {
    const away = data.outwards!.filter((x) => x.outward_id === r.outward_id && !isZero(x.away_kg));
    open({
      title: `Close ${r.outward_no}`, danger: true,
      about: <>What is still away is written off: {away.map((x) => `${kg(x.away_kg)} kg of ${x.item_name}`).join(", ")}. Only close it when it will not come back.</>,
      action: "store/close-outward", button: "Close and write off", done: `${r.outward_no} closed`,
      fields: [{ name: "note", label: "Reason", type: "note" }],
      body: (v) => ({ outwardId: r.outward_id, note: v.note }),
    });
  };

  const sends = me.is_head || me.pools_handled.length > 0;
  useStart({ "job-work": sends && (() => send("job_work")), returnable: sends && (() => send("returnable")) });
  return (
    <Panel
      note="What is still out is shown first. One past its date also shows on Home and in Reports until it is received or closed."
      action={<>
        {find}
        <Button onClick={() => setAll(!all)}>{all ? "Only what is still out" : "Show all"}</Button>
        {sends && <Button tone="main" onClick={() => send("job_work")}><Factory size={16} aria-hidden />Job work</Button>}
        {sends && <Button tone="main" onClick={() => send("returnable")}><PackageOpen size={16} aria-hidden />Returnable</Button>}
      </>}
    >
      <Table head={["Outward", "Sent to", "Material", "Purpose", { n: "Sent" }, { n: "Back" }, { n: "Still out" }, "Due back", ""]} empty={data.outwards!.length ? "Nothing matches." : "Nothing has been sent out yet."}>
        {rows.map((r) => (
          <tr key={r.line_id} className={r.closed_at && isZero(r.away_kg) ? "text-soft" : ""}>
            <td className="font-medium whitespace-nowrap">{r.outward_no}<span className="block text-xs font-normal text-soft">{day(r.outward_date)} · {r.sent_by}</span><span className="block text-xs font-normal text-soft">Challan {r.challan_no}</span></td>
            <td className="min-w-32">{r.party}<span className="block">{r.kind === "job_work" ? <span className="text-xs text-soft">Job work{r.gstin ? ` · ${r.gstin}` : ""}</span> : <Badge>Returnable</Badge>}</span></td>
            <td className="min-w-40">{r.item_name}<LotLink lot={r.lot_no} go={go} /><span className="block text-xs text-soft">From {r.from_spot}</span></td>
            <td>{r.purpose}</td>
            <td className="num">{kg(r.sent_kg)}<span className="block text-xs text-soft">{rupees(r.value_rs)}</span></td>
            <td className="num">{isZero(r.received_kg) ? "–" : kg(r.received_kg)}
              {!isZero(r.loss_kg) && <span className="block text-xs text-warn">{kg(r.loss_kg)} lost</span>}
              {!isZero(r.written_off_kg) && <span className="block text-xs text-bad">{kg(r.written_off_kg)} written off</span>}
            </td>
            <td className="num font-semibold">{isZero(r.away_kg) ? <Badge tone="good">Back</Badge> : kg(r.away_kg)}</td>
            <td className="whitespace-nowrap"><Due r={r} />{r.close_note && <span className="block text-xs text-soft">Closed: {r.close_note}</span>}</td>
            <td>
              <div className="flex items-center justify-end gap-2">
                {!isZero(r.away_kg) && keeps(me, r.pool) && <Button small tone="main" onClick={() => receive(r)}>Receive</Button>}
                {!isZero(r.away_kg) && me.is_head && <Button small onClick={() => close(r)}>Close</Button>}
              </div>
            </td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}

const csvCell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

/** ITC-04: goods sent to job workers and received back, for the accountant to file. */
export function Itc04({ rows }: { rows: Row[] }) {
  const head = ["Direction", "Date", "Outward", "Challan", "Their challan", "Job worker", "GSTIN", "State", "Item code", "Item", "HSN", "Lot", "Kg", "Value", "Process"];
  const download = () => {
    const lines = [head, ...rows.map((r) => [r.direction, r.on_date, r.outward_no, r.challan_no, r.their_challan_no, r.job_worker, r.gstin, r.state, r.item_code, r.item_name, r.hsn_code, r.lot_no, r.kg, r.value_rs, r.process])];
    const url = URL.createObjectURL(new Blob([lines.map((l) => l.map(csvCell).join(",")).join("\r\n")], { type: "text/csv" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "itc-04-job-work.csv" });
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Panel title="ITC-04 job work register" note="Goods sent to job workers, and what came back or was lost in the process. Download it for the return."
      action={rows.length > 0 && <Button onClick={download}><Download size={16} aria-hidden />Download CSV</Button>}>
      <Table head={["Date", "Direction", "Job worker", "Material", "HSN", { n: "Kg" }, { n: "Value" }, "Challan"]} empty="Nothing has gone for job work yet.">
        {rows.map((r) => (
          <tr key={r.key}>
            <td className="whitespace-nowrap">{day(r.on_date)}</td>
            <td>{r.direction === "sent" ? "Sent" : r.direction === "received" ? "Received back" : r.direction === "process loss" ? <span className="text-warn">Process loss</span> : <span className="text-bad">Written off</span>}</td>
            <td>{r.job_worker}<span className="block text-xs text-soft">{r.gstin ?? "No GSTIN"} · {r.state}</span></td>
            <td>{r.item_name}<span className="block text-xs text-soft">Lot {r.lot_no} · {r.process}</span></td>
            <td>{r.hsn_code ?? <span className="text-soft">–</span>}</td>
            <td className="num">{kg(r.kg)}</td>
            <td className="num">{rupees(r.value_rs)}</td>
            <td className="whitespace-nowrap">{r.outward_no}<span className="block text-xs text-soft">{r.their_challan_no ? `Theirs ${r.their_challan_no}` : r.challan_no}</span></td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}
