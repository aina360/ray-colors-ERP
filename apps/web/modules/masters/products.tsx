"use client";
// Ray Colors' products are the finished goods of Setup. Darteno's machines and Ray Nano's fertilisers are only listed.
import { Package } from "lucide-react";
import { useState } from "react";
import { rupees } from "../../shared/lib";
import type { ScreenProps } from "../../shared/module-page";
import { Badge } from "../../shared/ui";
import { extras, OURS, Tabs } from "../crm/common";
import { by, Listing, Owner } from "../crm/listing";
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
  return (
    <Listing id={`products-${business}`} noun="products" rows={data["other-products"]!.filter((p) => p.business === business).map((p) => ({ ...p, business: null }))} search={{ label: "Search name, HSN or kind", in: ["name", "hsn", "category"] }}
      groups={[{ label: "Kind", of: (p) => p.category }, { label: "Owner", of: (p) => p.owner_name }]} orders={[{ label: "Name, A to Z", by: by("name") }, { label: "Price, highest first", by: by("price", -1, true) }]}
      columns={[
        { label: "Product", td: "min-w-64 font-medium", cell: (p) => <>{p.name}{!p.is_active && <span className="ml-2"><Badge>Not in use</Badge></span>}{extras(p).map(([k, v]) => <span key={k} className="block text-xs font-normal text-soft">{k}: {v}</span>)}</> },
        { label: "Kind", cell: (p) => p.category ?? "–" }, { label: "HSN code", cell: (p) => p.hsn ?? "–" }, { label: "Price", num: true, cell: (p) => (p.price ? rupees(p.price) : "–") }, { label: "GST", num: true, cell: (p) => (p.tax_pct ? `${Number(p.tax_pct)}%` : "–") }, { label: "Owner", cell: (p) => <Owner name={p.owner_name} /> },
      ]}
      empty={{ icon: Package, title: "No products", text: `${business}'s products, as they were in Zoho. Only Management sees them.` }} />
  );
}
