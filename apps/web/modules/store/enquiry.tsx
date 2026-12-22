"use client";
// Looking things up: one building bay by bay, one lot's whole history, and the reports.
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { addKg, day, days, getList, isNegative, isZero, kg, rupees, time, type Row } from "../../shared/lib";
import type { ScreenProps } from "../../shared/module-page";
import { Badge, Button, inputClass, Panel, Table } from "../../shared/ui";
import { signed } from "./common";
import { LotLink } from "./entry";
import { Itc04 } from "./outwards";

export function Godowns({ data, go }: ScreenProps) {
  const godowns = [...new Map(data.places!.map((b) => [b.godown_id as string, b.godown_name as string])).entries()];
  const [godown, setGodown] = useState(godowns[0]?.[0]);
  const rows = data.stock!.filter((s) => s.godown_id === godown);
  const bays = data.places!.filter((b) => b.godown_id === godown);
  const pool = (c: string) => data.pools!.find((p) => p.code === c)?.name;
  const weight = (list: Row[]) => kg(addKg(list.map((s) => s.qty_kg)));
  const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
  return (
    <>
      <div role="group" aria-label="Godown" className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap sm:gap-3">
        {godowns.map(([id, name]) => {
          const on = id === godown;
          return (
            <button key={id} type="button" aria-pressed={on} onClick={() => setGodown(id)}
              className={`rounded-xl border px-4 py-3 text-left transition-colors sm:min-w-44 ${on ? "border-brand bg-brand text-white shadow-sm" : "border-line bg-panel hover:border-edge"}`}>
              <span className="block font-semibold">{name}</span>
              <span className={`block text-xs tabular-nums ${on ? "text-white/80" : "text-soft"}`}>{weight(data.stock!.filter((s) => s.godown_id === id))} kg</span>
            </button>
          );
        })}
      </div>
      {bays.map((b) => {
        const own = rows.filter((s) => s.sub_location_id === b.id);
        return (
          <Panel key={b.id} title={b.name} action={own.length > 0 && (
            <p className="text-soft tabular-nums">
              {count(own.length, "lot")} · {count(own.reduce((n, s) => n + Number(s.bag_count), 0), "bag")} · <b className="text-base font-semibold text-ink">{weight(own)} kg</b>
            </p>
          )}>
            {/* The same column widths in every bay, so the figures run straight down the page. */}
            <div className="sm:[&_table]:table-fixed sm:[&_th:nth-child(1)]:w-[34%] sm:[&_th:nth-child(2)]:w-[27%]">
              <Table head={["Item", "Pool", { n: "Kg" }, { n: "Bags" }, { n: "Age" }]} empty="Nothing in this bay.">
                {own.map((s) => (
                  <tr key={s.location_id}>
                    <td><span className="font-semibold">{s.item_name}</span><LotLink lot={s.lot_no} go={go} /></td>
                    <td><span className="inline-flex flex-wrap items-center gap-2">{pool(s.pool)}{s.non_moving_flag && <Badge tone="warn">Non-moving</Badge>}</span></td>
                    <td className="num text-[0.9375rem] font-semibold">{kg(s.qty_kg)}</td>
                    <td className="num">{s.bag_count}{!isZero(s.loose_kg) && <span className="block text-xs text-soft">+ {kg(s.loose_kg)} kg loose</span>}</td>
                    <td className="num text-soft">{days(s.age_days)}</td>
                  </tr>
                ))}
              </Table>
            </div>
          </Panel>
        );
      })}
    </>
  );
}

// ------------------------------------------------------------------- trace

type Found = { ref: string; back: Row[]; forward: Row[]; ledger: Row[] };
const indent = (depth: number) => ({ paddingLeft: `${1 + depth * 1.5}rem` });

export function Trace({ record, go }: ScreenProps) {
  const [ref, setRef] = useState(record ?? "");
  const [found, setFound] = useState<Found>();
  const [failed, setFailed] = useState<string>();
  const search = useCallback(async (text: string) => {
    if (!text.trim()) return;
    const lists = ["trace-back", "trace-forward", "lot-ledger"].map((l) => getList(`store/${l}?lot=${encodeURIComponent(text.trim())}`));
    try {
      const [back, forward, ledger] = (await Promise.all(lists)) as [Row[], Row[], Row[]];
      setFound({ ref: text.trim(), back, forward, ledger });
      setFailed(undefined);
    } catch (e) {
      setFailed((e as Error).message);
    }
  }, []);
  useEffect(() => void (record && search(record)), [record, search]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ref.trim() && ref.trim() !== record) go("Trace", ref.trim());
    else void search(ref);
  };
  const nothing = found && found.back.length + found.forward.length + found.ledger.length === 0;
  return (
    <>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1">
          <span className="font-medium">Lot number or supplier batch number</span>
          <input className={`${inputClass} sm:w-80`} autoComplete="off" value={ref} onChange={(e) => setRef(e.target.value)} />
        </label>
        <Button type="submit" tone="main">Trace</Button>
      </form>
      {failed && <p role="alert" className="rounded-lg bg-bad-soft px-4 py-3 text-bad">{failed}</p>}
      {nothing && <p className="rounded-xl border border-line bg-panel px-4 py-10 text-center text-soft">Nothing is recorded under “{found.ref}”.</p>}
      {!!found?.back.length && (
        <Panel title={`What went into lot ${found.ref}`} note="Back to every supplier batch, through each work order on the way.">
          <Table head={["Lot", "Material", "Used in", { n: "Kg used" }, "Supplier", "QC"]} empty="">
            {found.back.map((r, n) => (
              <tr key={n}>
                <td style={indent(r.depth)}><LotLink lot={r.lot_no} go={go} /></td>
                <td>{r.item_name}<span className="block text-xs text-soft">{r.pools}</span></td>
                <td className="whitespace-nowrap">{r.used_in ?? "–"}</td>
                <td className="num">{kg(r.used_kg)}</td>
                <td>{r.supplier ? <>{r.supplier}<span className="block text-xs text-soft">Batch {r.supplier_batch_no} · {r.grn_no} · {day(r.grn_date)}</span></> : r.supplier_batch_no ? `Batch ${r.supplier_batch_no}` : "–"}</td>
                <td className="max-w-xs">{r.qc ?? "–"}</td>
              </tr>
            ))}
          </Table>
        </Panel>
      )}
      {!!found?.forward.length && (
        <Panel title={`Where ${found.ref} went`} note="Every lot it ended up in, what is still in stock, and what has left.">
          <Table head={["Lot", "Material", "Made by", { n: "In stock" }, "Where", "Went out"]} empty="">
            {found.forward.map((r, n) => (
              <tr key={n}>
                <td style={indent(r.depth)}><LotLink lot={r.lot_no} go={go} /></td>
                <td>{r.item_name}</td>
                <td className="whitespace-nowrap">{r.made_by ?? "–"}</td>
                <td className="num font-semibold">{kg(r.stock_kg)}</td>
                <td>{r.stock_at ?? "–"}</td>
                <td>{r.went_out ?? "–"}</td>
              </tr>
            ))}
          </Table>
        </Panel>
      )}
      {!!found?.ledger.length && (
        <Panel title={`Every movement of lot ${found.ref}`}>
          <Table head={["When", "Material", "From", "To", { n: "Kg" }, { n: "Left in godowns" }, "Reason", "By"]} empty="">
            {found.ledger.map((m) => (
              <tr key={m.id}>
                <td className="whitespace-nowrap">{time(m.moved_at)}</td>
                <td>{m.item_name}</td>
                <td>{m.from_place}{m.from_spot && <span className="block text-xs whitespace-nowrap text-soft">{m.from_spot}</span>}</td>
                <td>{m.to_place}{m.to_spot && <span className="block text-xs whitespace-nowrap text-soft">{m.to_spot}</span>}</td>
                <td className="num">{kg(m.qty_kg)}</td>
                <td className="num font-semibold">{kg(m.balance_kg)}</td>
                <td>{m.reason}{m.is_reversal && <span className="ml-2"><Badge tone="warn">Reversal</Badge></span>}<span className="block text-xs text-soft">{m.doc_ref}</span></td>
                <td className="whitespace-nowrap">{m.user_name}<span className="block text-xs text-soft">{m.position_name}</span></td>
              </tr>
            ))}
          </Table>
        </Panel>
      )}
    </>
  );
}

// ----------------------------------------------------------------- reports

const screenFor: Record<string, string> = { transfer_late: "Transfers", correction_waiting: "Corrections", balance_wrong: "Movements", reorder: "Stock", outward_overdue: "Out and back" };

export function Reports({ data, go }: ScreenProps) {
  const value = data.valuation!;
  const total = value[0];
  return (
    <>
      <Panel title="Needs attention">
        <Table head={["What", "Reference", "Since", ""]} empty="Nothing needs attention.">
          {data.alerts!.map((a) => (
            <tr key={`${a.kind}${a.ref}`}>
              <td className={a.kind === "balance_wrong" ? "font-semibold text-bad" : ""}>{a.message}</td>
              <td className="whitespace-nowrap">{a.ref}</td>
              <td className="whitespace-nowrap">{time(a.since)}</td>
              <td className="text-right"><Button small onClick={() => go(screenFor[a.kind]!)}>Open</Button></td>
            </tr>
          ))}
        </Table>
      </Panel>

      <Panel title="Minimum levels" note="Free stock against each item's minimum, as on the RM Stock and Finished Goods sheets. Set the levels in Setup, Items.">
        <Table head={["Item", { n: "Free" }, { n: "Minimum" }, { n: "Reorder qty" }, { n: "Waiting for QC" }, "Status"]} empty="No item has a minimum level yet.">
          {data.reorder!.map((r) => (
            <tr key={r.item_id}>
              <td><span className="font-medium">{r.item_name}</span> <span className="text-soft">{r.item_code}</span></td>
              <td className="num">{kg(r.free_kg)}</td>
              <td className="num">{kg(r.min_level_kg)}</td>
              <td className="num">{isZero(r.reorder_kg) ? "" : kg(r.reorder_kg)}</td>
              <td className="num">{isZero(r.awaiting_qc_kg) ? "" : kg(r.awaiting_qc_kg)}</td>
              <td>{r.needs_reorder ? <Badge tone="bad">Reorder</Badge> : <Badge tone="good">Sufficient</Badge>}</td>
            </tr>
          ))}
        </Table>
      </Panel>

      <Panel title="In transit" note="Sent from one godown and not yet received at the other.">
        <Table head={["Challan", "Material", "From", "To", { n: "Kg" }, { n: "On the way for" }]} empty="Nothing is in transit.">
          {data["in-transit"]!.map((t) => (
            <tr key={t.line_id}>
              <td className="font-medium whitespace-nowrap">{t.challan_no}</td>
              <td>{t.item_name}<LotLink lot={t.lot_no} go={go} /></td>
              <td>{t.from_godown}</td>
              <td>{t.to_godown}</td>
              <td className="num">{kg(t.in_transit_kg)}</td>
              <td className={`num ${t.hours >= 24 ? "font-semibold text-bad" : ""}`}>{t.hours < 48 ? `${t.hours} hours` : `${Math.floor(t.hours / 24)} days`}</td>
            </tr>
          ))}
        </Table>
      </Panel>

      <Panel title="Out to come back" note="Job work and returnables still away, latest due first. Receive them on Out and back.">
        <Table head={["Outward", "With", "Material", { n: "Still out" }, "Due back"]} empty="Nothing is out.">
          {data.outwards!.filter((o) => !isZero(o.away_kg)).sort((a, b) => b.days_over - a.days_over).map((o) => (
            <tr key={o.line_id}>
              <td className="font-medium whitespace-nowrap">{o.outward_no}<span className="block text-xs font-normal text-soft">{o.kind === "job_work" ? "Job work" : "Returnable"} · {day(o.outward_date)}</span></td>
              <td>{o.party}<span className="block text-xs text-soft">{o.purpose}</span></td>
              <td>{o.item_name}<LotLink lot={o.lot_no} go={go} /></td>
              <td className="num">{kg(o.away_kg)}</td>
              <td className={`whitespace-nowrap ${o.days_over > 0 ? "font-semibold text-bad" : ""}`}>{day(o.expected_back)}{o.days_over > 0 && <span className="block text-xs">{o.days_over} days late</span>}</td>
            </tr>
          ))}
        </Table>
      </Panel>

      <Itc04 rows={data.itc04!} />

      <Panel title="Stock value" note={!total ? undefined : total.agrees ? `Total ${rupees(total.all_value)} for ${kg(total.all_kg)} kg. Worked out again from every movement, it gives the same figure.` : "This does not agree with the movement records. Stop and call support."}>
        <Table head={["Pool", "Place", { n: "Kg" }, { n: "Value" }]} empty="No stock.">
          {value.map((v) => (
            <tr key={`${v.pool}${v.place}`}>
              <td className="font-medium">{v.pool_name}</td>
              <td>{v.place}</td>
              <td className="num">{kg(v.kg)}</td>
              <td className="num font-semibold">{rupees(v.value)}</td>
            </tr>
          ))}
        </Table>
      </Panel>

      <Panel title="Age of stock" note="Kg by days since the material was received or made. Moving it between godowns does not make it younger.">
        <Table head={["Item", "Pool", { n: "Up to 30 days" }, { n: "31 to 90" }, { n: "91 to 240" }, { n: "Over 240" }, { n: "Non-moving" }]} empty="No stock.">
          {data.ageing!.map((a) => (
            <tr key={`${a.pool}${a.item_id}`}>
              <td className="font-medium">{a.item_name}</td>
              <td>{a.pool_name}</td>
              {[a.kg_0_30, a.kg_31_90, a.kg_91_240, a.kg_over_240, a.kg_non_moving].map((v: string, n) => (
                <td key={n} className={`num ${isZero(v) ? "text-soft" : n === 4 ? "font-semibold text-warn" : ""}`}>{isZero(v) ? "–" : kg(v)}</td>
              ))}
            </tr>
          ))}
        </Table>
      </Panel>

      <Panel title="Difference register" note="Kg found and lost through approved corrections, by who raised them.">
        <Table head={["Item", "Pool", "Godown", "Raised by", { n: "Corrections" }, { n: "Found" }, { n: "Lost" }, { n: "Net" }]} empty="No corrections have been approved yet.">
          {data.differences!.map((d) => (
            <tr key={d.key}>
              <td className="font-medium">{d.item_name}</td>
              <td>{d.pool_name}</td>
              <td>{d.godown_name}</td>
              <td>{d.position_name}</td>
              <td className="num">{d.corrections}</td>
              <td className="num">{kg(d.found_kg)}</td>
              <td className="num">{kg(d.lost_kg)}</td>
              <td className={`num font-semibold ${isNegative(d.net_kg) ? "text-bad" : ""}`}>{signed(d.net_kg)}</td>
            </tr>
          ))}
        </Table>
      </Panel>

      <Panel title="Reserved material used for something else">
        <Table head={["Item", "Used for", "Was reserved for", { n: "Times" }, "Reasons", "Last"]} empty="This has not happened yet.">
          {data.overrides!.map((o) => (
            <tr key={o.key}>
              <td className="font-medium">{o.item_name}</td>
              <td>{o.issued_to_ref}</td>
              <td>{o.taken_from}</td>
              <td className="num">{o.times}</td>
              <td>{o.reasons}</td>
              <td className="whitespace-nowrap">{time(o.last_at)}</td>
            </tr>
          ))}
        </Table>
      </Panel>
    </>
  );
}
