"use client";
import { Plus } from "lucide-react";
import { useState } from "react";
import { isNegative, isZero, kg, time, type Row } from "../../shared/lib";
import { useStart, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, Panel, Table } from "../../shared/ui";
import { packing, signed, spot } from "./common";

export function Audits({ data, open, go }: ScreenProps) {
  const { me } = useMe();
  const rounds = data["audit-rounds"]!;
  const [chosen, setChosen] = useState<string>();
  const round = rounds.find((r) => r.id === chosen) ?? rounds[0];
  // One godown at a time, so a counter walks one building before the next.
  const items = data["audit-items"]!.filter((i) => i.round_id === round?.id).sort((a, b) => a.godown_name.localeCompare(b.godown_name));
  const held = (i: Row) => data.stock!.filter((s) => s.item_id === i.item_id && s.pool === i.pool && s.godown_id === i.godown_id);
  const waiting = (i: Row) => !i.is_resolved && i.is_mismatch && data.corrections!.some((c) => c.audit_item_id === i.id && (c.status === "pending" || c.status === "head_approved"));

  const start = () =>
    open({
      title: "New audit round", about: "Items are picked at random from every pool that has stock. The counter cannot be someone who keeps any of it, or whoever counted last time.",
      action: "store/create-audit-round", button: "Start round", done: "Audit round started",
      fields: [
        { name: "samplePct", label: "Share of items to count (5 to 15%)", type: "kg", initial: "10" },
        { name: "headId", label: "Counted by", type: "select", options: data.users!.filter((u) => u.is_head).map((u) => ({ value: u.id, label: `${u.name} (${u.position_name})` })) },
      ],
      body: (v) => v,
    });
  const count = (i: Row) =>
    open({
      title: `Count ${i.item_name}`, about: `${i.pool_name} in ${i.godown_name}. Look in ${[...new Set(held(i).map((s) => s.sub_location_name))].join(", ") || "every bay"}. Count all lots together.`,
      action: "store/record-count", button: "Save count", done: "Count saved",
      fields: [
        { name: "bags", label: "Bags", type: "bags", optional: true, hint: "Count an opened bag as a bag." },
        { name: "looseKg", label: "Kg in the opened bag", type: "kg", optional: true },
        { name: "kg", label: "Total kg, if weighed", type: "kg", optional: true, hint: "Left empty, it is worked out from the bags." },
      ],
      body: (v) => ({ ...v, looseKg: v.looseKg || (v.bags ? "0" : ""), auditItemId: i.id }),
    });
  const correct = (i: Row) =>
    open({
      title: `Explain ${i.item_name}`, action: "store/raise-correction", button: "Raise correction", done: "Correction raised. It needs a head, then Management",
      about: <>The count is <b className="text-ink">{signed(i.remaining_gap_kg)} kg</b> against the book. Choose the lot that is off and enter what is really there.</>,
      fields: [
        { name: "at", label: "Lot and place", type: "select", options: held(i).map((s) => ({ value: `${s.lot_id}|${s.sub_location_id}`, label: `${s.lot_no}, ${spot(s)}: ${kg(s.qty_kg)} kg` })) },
        { name: "actualKg", label: "Kg actually there", type: "kg" }, { ...packing[0]!, name: "actualBags" },
        { name: "finding", label: "What went wrong" },
      ],
      body: ({ at, ...v }) => {
        const [lotId, subLocationId] = at!.split("|");
        return { ...v, lotId, subLocationId, auditItemId: i.id };
      },
    });
  const clear = (r: Row) =>
    open({ title: `Clear ${r.round_no}`, about: "Closes the round. It cannot be reopened.", action: "store/clear-audit-round", button: "Clear round", done: `${r.round_no} cleared`, fields: [], body: () => ({ roundId: r.id }) });

  useStart({ round: me.is_management && start });
  return (
    <>
      <Panel title="Rounds" note="Management starts a round and clears it." action={me.is_management && <Button tone="main" onClick={start}><Plus size={16} aria-hidden />New round</Button>}>
        <Table head={["Round", "Counted by", { n: "Items" }, { n: "Counted" }, { n: "Settled" }, "Status", ""]} empty="No audit rounds yet.">
          {rounds.map((r) => (
            <tr key={r.id} className={r.id === round?.id ? "bg-brand-soft" : ""}>
              <td className="font-medium whitespace-nowrap">{r.round_no}<span className="block text-xs font-normal text-soft">{time(r.snapshot_at)}</span></td>
              <td>{r.head}</td>
              <td className="num">{r.items}</td>
              <td className="num">{r.counted}</td>
              <td className="num">{r.resolved}</td>
              <td>{r.status === "open" ? <Badge tone="warn">Open</Badge> : <><Badge tone="good">Cleared</Badge><span className="block text-xs text-soft">by {r.cleared_by}</span></>}</td>
              <td>
                <div className="flex justify-end gap-1.5">
                  {r.id !== round?.id && <Button small onClick={() => setChosen(r.id)}>Show</Button>}
                  {r.status === "open" && me.is_management && <Button small tone="main" disabled={r.resolved < r.items} title={r.resolved < r.items ? "Every item must be settled first" : undefined} onClick={() => clear(r)}>Clear round</Button>}
                </div>
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      {round && (
        <Panel title={`Count list for ${round.round_no}`} note={`${round.status === "open" && round.assigned_head_id !== me.id ? `${round.head} counts this round. ` : ""}The book figure stays hidden until the count is entered, so it cannot influence the counter.`}>
          <Table head={["Godown", "Item", "Bays", { n: "Counted" }, { n: "Book" }, { n: "Gap" }, { n: "Allowed" }, "Result", ""]} empty="Nothing in this round.">
            {items.map((i) => (
              <tr key={i.id}>
                <td className="whitespace-nowrap">{i.godown_name}</td>
                <td><span className="font-medium">{i.item_name}</span><span className="block text-xs text-soft">{i.pool_name}</span></td>
                <td>{[...new Set(held(i).map((s) => s.sub_location_name))].join(", ") || "–"}</td>
                {i.counted_kg === null ? <td colSpan={4} className="text-center text-soft">Not counted yet</td> : (
                  <>
                    <td className="num font-semibold">{kg(i.counted_kg)}</td>
                    <td className="num">{kg(i.book_kg)}{!isZero(i.moved_kg) && <span className="block text-xs text-soft">{signed(i.moved_kg)} moved since</span>}</td>
                    <td className={`num ${i.is_mismatch ? "font-semibold text-bad" : ""}`}>{signed(i.gap_kg)}{!isZero(i.corrected_kg) && <span className="block text-xs font-normal text-soft">{signed(i.corrected_kg)} corrected</span>}</td>
                    <td className="num">{kg(i.tolerance_kg)}</td>
                  </>
                )}
                <td>{i.counted_kg !== null && (i.is_resolved ? <Badge tone="good">{i.is_mismatch ? "Corrected" : "Matches"}</Badge> : waiting(i) ? <Badge tone="warn">Waiting for approval</Badge> : <Badge tone="bad">{isNegative(i.remaining_gap_kg) ? "Short" : "Extra"}</Badge>)}</td>
                <td>
                  {round.status === "open" && (
                    <div className="flex justify-end gap-1.5">
                      {i.counted_kg !== null && !i.is_resolved && (waiting(i) ? <Button small onClick={() => go("Corrections")}>See correction</Button> : <Button small tone="main" onClick={() => correct(i)}>Explain</Button>)}
                      {round.assigned_head_id === me.id && !waiting(i) && isZero(i.corrected_kg) && <Button small tone={i.counted_kg === null ? "main" : "plain"} onClick={() => count(i)}>{i.counted_kg === null ? "Count" : "Recount"}</Button>}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        </Panel>
      )}
    </>
  );
}
