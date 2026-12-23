"use client";
import { Plus } from "lucide-react";
import type { Row } from "../../shared/lib";
import { useStart, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, Panel, Table, useFind, type Field, type FormSpec } from "../../shared/ui";
import { sells } from "../registry";

const fields = (p?: Row): Field[] => [
  { name: "name", label: "Name", initial: p?.name },
  { name: "gstin", label: "GSTIN", optional: true, initial: p?.gstin ?? "", hint: "15 letters and digits. Leave empty if unregistered." },
  { name: "state", label: "State", initial: p?.state ?? "Gujarat" }, { name: "city", label: "City", optional: true, initial: p?.city ?? "" },
  { name: "contactName", label: "Contact person", optional: true, initial: p?.contact_name ?? "" }, { name: "phone", label: "Phone", optional: true, initial: p?.phone ?? "" },
  { name: "address", label: "Address", type: "note", optional: true, initial: p?.address ?? "" }, { name: "pincode", label: "PIN code", optional: true, initial: p?.pincode ?? "" },
  { name: "pan", label: "PAN", optional: true, initial: p?.pan ?? "" },
];
/** A new customer, or one to change. Leads and deals call it an account. */
export const partyForm = (p?: Row, word: "Party" | "Account" = "Party"): FormSpec => p ? {
  title: `Change ${p.name}`, action: "sales/edit-party", button: "Save", done: `${word} saved`,
  fields: [...fields(p), { name: "active", label: "In use", type: "select", initial: String(p.is_active), options: [{ value: "true", label: "Yes" }, { value: "false", label: "No, switched off" }] }],
  body: (v) => ({ ...v, active: v.active === "true", id: p.id }),
} : { title: `New ${word.toLowerCase()}`, action: "sales/add-party", button: "Add", done: `${word} added`, fields: fields(), body: (v) => v };

export function Parties({ data, open }: ScreenProps) {
  const { me } = useMe();
  const [rows, find] = useFind(data["all-parties"]!, ["name", "city", "state", "gstin"], "Find a party");
  const add = () => open(partyForm());
  useStart({ party: sells(me) && add });
  return (
    <Panel action={<>{find}{sells(me) && <Button tone="main" onClick={add}><Plus size={16} aria-hidden />New party</Button>}</>}>
      <Table head={["Party", "GSTIN", "City and state", "Contact", { n: "Open orders" }, ""]} empty={data["all-parties"]!.length ? "Nothing matches." : "No parties yet."}>
        {rows.map((p) => (
          <tr key={p.id} className={p.is_active ? "" : "text-soft"}>
            <td className="font-medium">{p.name}{!p.is_active && <span className="ml-2"><Badge>Switched off</Badge></span>}</td>
            <td className="whitespace-nowrap">{p.gstin ?? <span className="text-soft">Unregistered</span>}</td>
            <td className="min-w-48">{[p.city, p.state].filter(Boolean).join(", ")}{p.address && <span className="block max-w-80 text-xs text-soft">{p.address}{p.pincode && ` ${p.pincode}`}</span>}</td>
            <td>{p.contact_name}{p.phone && <span className="block text-xs text-soft">{p.phone}</span>}</td>
            <td className="num">{p.open_orders}<span className="block text-xs text-soft">of {p.orders}</span></td>
            <td className="text-right">{sells(me) && <Button small onClick={() => open(partyForm(p))}>Change</Button>}</td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}
