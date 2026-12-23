"use client";
// Who material is bought from: the suppliers of the database, called vendors on screen as in Zoho.
import { Plus } from "lucide-react";
import type { Row } from "../../shared/lib";
import { useStart, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, Panel, Table, useFind, type Field } from "../../shared/ui";
import { extras, isOurs, useBusiness, Whose } from "../crm/common";
import { buys } from "../registry";

export function Vendors({ data, open }: ScreenProps) {
  const { me } = useMe();
  const [mine, businesses, several] = useBusiness(data.suppliers!);
  const [rows, find] = useFind(mine, ["name", "gstin", "contact_name", "phone", "email", "city", "state"], "Find a vendor");
  const f = (name: string, label: string, initial?: string | null, more: Partial<Field> = {}): Field => ({ name, label, optional: true, initial: initial ?? "", ...more });
  const fields = (s?: Row): Field[] => [
    f("name", "Name", s?.name, { optional: false }), f("gstin", "GSTIN", s?.gstin, { hint: "15 letters and digits." }), f("pan", "PAN", s?.pan),
    f("contactName", "Contact person", s?.contact_name), f("phone", "Phone", s?.phone), f("email", "Email", s?.email),
    f("address", "Address", s?.address, { type: "note" }), f("city", "City", s?.city), f("state", "State", s?.state), f("pincode", "PIN code", s?.pincode),
  ];
  const add = () => open({ title: "New vendor", wide: true, extra: () => null, action: "purchase/add-supplier", button: "Add", done: "Vendor added", fields: fields(), body: (v) => v });
  const edit = (s: Row) => open({
    title: `Change ${s.name}`, wide: true, extra: () => null, action: "purchase/edit-supplier", button: "Save", done: "Vendor saved",
    fields: [...fields(s), { name: "active", label: "In use", type: "select", initial: String(s.is_active), options: [{ value: "true", label: "Yes" }, { value: "false", label: "No, switched off" }] }],
    body: (v) => ({ ...v, active: v.active === "true", id: s.id }),
  });
  useStart({ vendor: buys(me) && add });
  return (
    <Panel note={businesses || `${rows.length} vendors`} action={<>{find}{buys(me) && <Button tone="main" onClick={add}><Plus size={16} aria-hidden />New vendor</Button>}</>}>
      <Table head={["Vendor", "GSTIN", "Address", "Contact", ""]} empty={data.suppliers!.length ? "Nothing matches." : "No vendors yet."}>
        {rows.map((s) => (
          <tr key={s.id} className={s.is_active ? "" : "text-soft"}>
            <td className="min-w-48 font-medium">{s.name}{!s.is_active && <span className="ml-2"><Badge>Switched off</Badge></span>}<Whose r={s} several={several} />{extras(s).map(([k, v]) => <span key={k} className="block text-xs font-normal text-soft">{k}: {v}</span>)}</td>
            <td className="whitespace-nowrap">{s.gstin ?? <span className="text-soft">Not known</span>}{s.pan && <span className="block text-xs text-soft">PAN {s.pan}</span>}</td>
            <td className="max-w-96 min-w-48">{s.address}<span className="block text-xs text-soft">{[s.city, s.state, s.pincode].filter(Boolean).join(", ")}</span></td>
            <td>{s.contact_name}<span className="block text-xs text-soft">{[s.phone, s.other_phones].filter(Boolean).join(", ")}</span>{s.email && <span className="block text-xs break-all text-soft">{s.email}</span>}</td>
            <td className="text-right">{buys(me) && isOurs(s) && <Button small onClick={() => edit(s)}>Change</Button>}</td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}
