"use client";
// Who material is bought from: the suppliers of the database, called vendors on screen as in Zoho.
import { Factory } from "lucide-react";
import type { Row } from "../../shared/lib";
import { useStart, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, type Field } from "../../shared/ui";
import { extras, isOurs, Whose } from "../crm/common";
import { by, Listing } from "../crm/listing";
import { buys } from "../registry";

export function Vendors({ data, open }: ScreenProps) {
  const { me } = useMe();
  const f = (name: string, label: string, initial?: string | null, more: Partial<Field> = {}): Field => ({ name, label, optional: true, initial: initial ?? "", ...more });
  const fields = (s?: Row): Field[] => [
    f("name", "Name", s?.name, { optional: false }), f("gstin", "GSTIN", s?.gstin, { hint: "15 letters and digits." }), f("pan", "PAN", s?.pan),
    f("contactName", "Contact person", s?.contact_name), f("phone", "Phone", s?.phone), f("email", "Email", s?.email),
    f("address", "Address", s?.address, { type: "note" }), f("city", "City", s?.city), f("state", "State", s?.state), f("pincode", "PIN code", s?.pincode),
  ];
  const add = () => open({ title: "New vendor", page: { back: "vendors", icon: Factory }, action: "purchase/add-supplier", button: "Add", done: "Vendor added", fields: fields(), body: (v) => v });
  const edit = (s: Row) => open({
    title: `Change ${s.name}`, page: { back: "vendors", icon: Factory }, action: "purchase/edit-supplier", button: "Save", done: "Vendor saved",
    fields: [...fields(s), { name: "active", label: "In use", type: "choice", initial: String(s.is_active), options: [{ value: "true", label: "Yes" }, { value: "false", label: "No, switched off" }] }],
    body: (v) => ({ ...v, active: v.active === "true", id: s.id }),
  });
  useStart({ vendor: buys(me) && add });
  return (
    <Listing id="vendors" noun="vendors" rows={data.suppliers!} search={{ label: "Search vendor, GSTIN or city", in: ["name", "gstin", "contact_name", "phone", "email", "city", "state"] }}
      tabs={[{ value: "all", label: "All", is: () => true }, { value: "used", label: "In use", is: (s) => s.is_active }, { value: "off", label: "Switched off", is: (s) => !s.is_active }]}
      groups={[{ label: "State", of: (s) => s.state }, { label: "City", of: (s) => s.city }]} orders={[{ label: "Name, A to Z", by: by("name") }, { label: "City, A to Z", by: by("city") }]}
      columns={[
        { label: "Vendor", td: "min-w-48 font-medium", cell: (s, several) => <>{s.name}{!s.is_active && <span className="ml-2"><Badge>Switched off</Badge></span>}<Whose r={s} several={several} />{extras(s).map(([k, v]) => <span key={k} className="block text-xs font-normal text-soft">{k}: {v}</span>)}</> },
        { label: "GSTIN", td: "whitespace-nowrap", cell: (s) => <>{s.gstin ?? <span className="text-soft">Not known</span>}{s.pan && <span className="block text-xs text-soft">PAN {s.pan}</span>}</> },
        { label: "Address", td: "max-w-96 min-w-48", cell: (s) => <>{s.address}<span className="block text-xs text-soft">{[s.city, s.state, s.pincode].filter(Boolean).join(", ")}</span></> },
        { label: "Contact", cell: (s) => <>{s.contact_name}<span className="block text-xs text-soft">{[s.phone, s.other_phones].filter(Boolean).join(", ")}</span>{s.email && <span className="block text-xs break-all text-soft">{s.email}</span>}</> },
        { label: "", td: "text-right", cell: (s) => buys(me) && isOurs(s) && <Button small onClick={() => edit(s)}>Change</Button> },
      ]}
      add={buys(me) ? { label: "New vendor", onClick: add } : undefined} empty={{ icon: Factory, title: "No vendors yet", text: "Who material is bought from, with GSTIN, address and contact." }} />
  );
}
