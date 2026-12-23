"use client";
// Ray Colors' products are the finished goods of Setup. Darteno's machines and Ray Nano's fertilisers are only listed.
import { useState } from "react";
import { rupees } from "../../shared/lib";
import type { ScreenProps } from "../../shared/module-page";
import { Badge, Panel, Table, useFind } from "../../shared/ui";
import { extras, OURS, Tabs, useSome } from "../crm/common";
import { Products } from "../setup";

export function AllProducts(props: ScreenProps) {
  const others = props.data["other-products"]!, [business, set] = useState(OURS);
  if (!others.length) return <Products {...props} />;
  const items = [{ value: OURS, label: OURS, n: props.data["all-items"]!.filter((i) => i.item_type === "FG").length }, ...["Darteno", "Ray Nano"].map((b) => ({ value: b, label: b, n: others.filter((p) => p.business === b).length }))];
  return (
    <>
      <Tabs label="Business" value={business} set={set} items={items} />
      {business === OURS ? <Products {...props} /> : <Others key={business} {...props} business={business} />}
    </>
  );
}

function Others({ data, business }: ScreenProps & { business: string }) {
  const [found, find] = useFind(data["other-products"]!.filter((p) => p.business === business), ["name", "hsn", "category"], "Find a product");
  const [rows, more] = useSome(found);
  return (
    <Panel note={`${found.length} products of ${business}, as they were in Zoho. Only Management sees them.`} action={find}>
      <Table head={["Product", "Kind", "HSN code", { n: "Price" }, { n: "GST" }, "Owner"]} empty="Nothing matches.">
        {rows.map((p) => (
          <tr key={p.id} className={p.is_active ? "" : "text-soft"}>
            <td className="min-w-64 font-medium">{p.name}{!p.is_active && <span className="ml-2"><Badge>Not in use</Badge></span>}{extras(p).map(([k, v]) => <span key={k} className="block text-xs font-normal text-soft">{k}: {v}</span>)}</td>
            <td>{p.category ?? "–"}</td><td>{p.hsn ?? "–"}</td><td className="num">{p.price ? rupees(p.price) : "–"}</td><td className="num">{p.tax_pct ? `${Number(p.tax_pct)}%` : "–"}</td><td className="whitespace-nowrap">{p.owner_name}</td>
          </tr>
        ))}
      </Table>
      {more}
    </Panel>
  );
}
