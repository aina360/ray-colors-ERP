"use client";
// Masters every module shares. Nothing is deleted here, only switched off.
import { Copy, KeyRound, Package, Pencil, Plus } from "lucide-react";
import { isZero, kg, time, type Row } from "../../shared/lib";
import { ModulePage, useStart, type Screen, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, More, Panel, Table, type Field } from "../../shared/ui";
import { by, Listing } from "../crm/listing";

const inUse = (r: Row): Field => ({ name: "active", label: "In use", type: "select", initial: String(r.is_active), options: [{ value: "true", label: "Yes" }, { value: "false", label: "No, switched off" }] });
const onOff = (v: Record<string, string>) => ({ ...v, active: v.active === "true" });
const Off = ({ r }: { r: Row }) => (r.is_active ? null : <span className="ml-2"><Badge>Switched off</Badge></span>);
const types: Record<string, string> = { RM: "Raw material", CHIP: "Chips", PACKING: "Packing", FG: "Finished goods" };
// The Min Level and Reorder Quantity columns of their RM Stock and Finished Goods sheets.
const levels = (i?: Row): Field[] => [
  { name: "minLevelKg", label: "Minimum level, kg", type: "kg", optional: true, initial: i && !isZero(i.min_level_kg) ? i.min_level_kg : "", hint: "When free stock falls below this, Store shows a Reorder alert. Leave empty for none." },
  { name: "reorderKg", label: "Reorder quantity, kg", type: "kg", optional: true, initial: i && !isZero(i.reorder_kg) ? i.reorder_kg : "" },
];

function WashingCategories({ data, open }: ScreenProps) {
  const { me } = useMe();
  const add = () =>
    open({
      title: "New washing category", action: "core/add-washing-category", button: "Add", done: "Category added",
      fields: [{ name: "code", label: "Short code", hint: "For example YELLOW." }, { name: "name", label: "Name", hint: "For example Yellow wash." }],
      body: (v) => v,
    });
  const edit = (c: Row) =>
    open({ title: `Change ${c.category_code}`, action: "core/edit-washing-category", button: "Save", done: "Category saved", fields: [{ name: "name", label: "Name", initial: c.name }, inUse(c)], body: (v) => ({ ...onOff(v), id: c.id }) });
  useStart({ category: me.is_head && add });
  return (
    <Panel note="A washing lot is tagged with its colour so it can be found and used in the right batch." action={me.is_head && <Button tone="main" onClick={add}><Plus size={16} aria-hidden />New category</Button>}>
      <Table head={["Code", "Name", { n: "Lots tagged" }, ""]} empty="No categories yet.">
        {data["all-washing-categories"]!.map((c) => (
          <tr key={c.id}>
            <td className="font-medium whitespace-nowrap">{c.category_code}</td>
            <td>{c.name}<Off r={c} /></td>
            <td className="num">{c.lots}</td>
            <td className="text-right">{me.is_head && <Button small onClick={() => edit(c)}>Change</Button>}</td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}

// Who material goes to for job work. ITC-04 lists each one with GSTIN and state.
function JobWorkers({ data, open }: ScreenProps) {
  const { me } = useMe();
  const fields = (w?: Row): Field[] => [
    { name: "name", label: "Name", initial: w?.name },
    { name: "gstin", label: "GSTIN", optional: true, initial: w?.gstin ?? "", hint: "15 letters and digits. Leave empty for an unregistered job worker." },
    { name: "state", label: "State", initial: w?.state ?? "Gujarat" },
    { name: "address", label: "Address", type: "note", optional: true, initial: w?.address ?? "" },
  ];
  const add = () => open({ title: "New job worker", action: "core/add-job-worker", button: "Add", done: "Job worker added", fields: fields(), body: (v) => v });
  const edit = (w: Row) =>
    open({ title: `Change ${w.name}`, action: "core/edit-job-worker", button: "Save", done: "Job worker saved", fields: [...fields(w), inUse(w)], body: (v) => ({ ...onOff(v), id: w.id }) });
  useStart({ "job-worker": me.is_head && add });
  return (
    <Panel note="Material sent for a process goes to one of these, from Store, Out and back." action={me.is_head && <Button tone="main" onClick={add}><Plus size={16} aria-hidden />New job worker</Button>}>
      <Table head={["Name", "GSTIN", "State", { n: "Outwards" }, ""]} empty="No job workers yet.">
        {data["all-job-workers"]!.map((w) => (
          <tr key={w.id}>
            <td className="font-medium">{w.name}<Off r={w} />{w.address && <span className="block text-xs font-normal text-soft">{w.address}</span>}</td>
            <td className="whitespace-nowrap">{w.gstin ?? <span className="text-soft">Unregistered</span>}</td>
            <td>{w.state}</td>
            <td className="num">{w.outwards}</td>
            <td className="text-right">{me.is_head && <Button small onClick={() => edit(w)}>Change</Button>}</td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}

/** Every item, or for Masters only the products: the finished goods. */
function ItemList({ data, open, products }: ScreenProps & { products?: boolean }) {
  const { me } = useMe();
  const what = products ? "product" : "item", all = data["all-items"]!.filter((i) => !products || i.item_type === "FG");
  const add = () =>
    open({
      title: `New ${what}`, action: "core/add-item", button: "Add", done: products ? "Product added" : "Item added",
      fields: [
        { name: "code", label: products ? "Product code" : "Item code" }, { name: "name", label: "Name" },
        ...(products ? [] : [{ name: "type", label: "Type", type: "select" as const, options: Object.entries(types).map(([value, label]) => ({ value, label })) }]),
        { name: "packKg", label: "Standard pack, kg per bag", type: "kg", hint: "This cannot be changed later, because bag counts depend on it." },
        ...levels(),
      ],
      body: (v) => (products ? { ...v, type: "FG" } : v),
    });
  const edit = (i: Row) =>
    open({
      title: `Change ${i.item_code}`, action: "core/edit-item", button: "Save", done: "Item saved",
      fields: [{ name: "name", label: "Name", initial: i.item_name }, ...levels(i), inUse(i)], body: (v) => ({ ...onOff(v), id: i.id }),
    });
  useStart({ [what]: me.is_head && add });
  return (
    <Listing id={`${what}s`} noun={`${what}s`} rows={all} search={{ label: "Search code or name", in: ["item_code", "item_name"] }}
      tabs={[{ value: "all", label: "All", is: () => true }, ...(products ? [{ value: "used", label: "In use", is: (i: Row) => i.is_active }, { value: "off", label: "Switched off", is: (i: Row) => !i.is_active }]
        : Object.entries(types).filter(([t]) => all.some((i) => i.item_type === t)).map(([value, label]) => ({ value, label, is: (i: Row) => i.item_type === value })))]}
      groups={[{ label: "Standard pack", of: (i) => `${kg(i.standard_pack_kg)} kg` }, { label: "Minimum", of: (i) => (isZero(i.min_level_kg) ? "None" : "Set") }]}
      orders={[{ label: "Code", by: by("item_code") }, { label: "Name, A to Z", by: by("item_name") }]}
      columns={[
        { label: "Code", td: "font-medium whitespace-nowrap", cell: (i) => i.item_code }, { label: "Name", cell: (i) => <>{i.item_name}<Off r={i} /></> },
        ...(products ? [] : [{ label: "Type", cell: (i: Row) => types[i.item_type] }]), { label: "Standard pack", num: true, cell: (i) => `${kg(i.standard_pack_kg)} kg` },
        { label: "Minimum", num: true, cell: (i) => (isZero(i.min_level_kg) ? <span className="text-soft">None</span> : `${kg(i.min_level_kg)} kg`) }, { label: "Reorder qty", num: true, cell: (i) => (isZero(i.reorder_kg) ? "" : `${kg(i.reorder_kg)} kg`) },
        { label: "", td: "text-right", cell: (i) => me.is_head && <Button small onClick={() => edit(i)}>Change</Button> },
      ]}
      add={me.is_head ? { label: `New ${what}`, onClick: add } : undefined} empty={{ icon: Package, title: `No ${what}s yet`, text: "Each has a code, a name and the kg in one bag." }} />
  );
}

const Items = (props: ScreenProps) => <ItemList {...props} />;
export const Products = (props: ScreenProps) => <ItemList {...props} products />;

function Godowns({ data, open }: ScreenProps) {
  const { me } = useMe();
  const guard = (g?: Row): Field => ({ name: "hasGuard", label: "Who clears the gate", type: "select", initial: String(g?.has_guard ?? true), options: [{ value: "true", label: "Security" }, { value: "false", label: "No guard: Dispatch Incharge or Security" }] });
  const add = () =>
    open({
      title: "New godown", action: "core/add-godown", button: "Add", done: "Godown added. Now add its bays",
      fields: [{ name: "code", label: "Short code", hint: "Used when loading stock from a spreadsheet, for example G4." }, { name: "name", label: "Name" }, { name: "address", label: "Address", optional: true, hint: "Printed on challans." }, guard()],
      body: (v) => ({ ...v, hasGuard: v.hasGuard === "true" }),
    });
  const edit = (g: Row) =>
    open({
      title: `Change ${g.godown_name}`, action: "core/edit-godown", button: "Save", done: "Godown saved",
      fields: [{ name: "name", label: "Name", initial: g.godown_name }, { name: "address", label: "Address", optional: true, initial: g.site_address ?? "" }, guard(g), inUse(g)],
      body: (v) => ({ ...onOff(v), hasGuard: v.hasGuard === "true", id: g.id }),
    });
  const addBay = (g: Row) =>
    open({ title: `New bay in ${g.godown_name}`, action: "core/add-bay", button: "Add", done: "Bay added", fields: [{ name: "code", label: "Short code" }, { name: "name", label: "Name" }], body: (v) => ({ ...v, godownId: g.id }) });
  const editBay = (b: Row) =>
    open({ title: `Change ${b.name}`, action: "core/edit-bay", button: "Save", done: "Bay saved", fields: [{ name: "name", label: "Name", initial: b.name }, inUse(b)], body: (v) => ({ ...onOff(v), id: b.id }) });
  useStart({ godown: me.is_head && add });
  return (
    <>
      {me.is_head && <div><Button tone="main" onClick={add}><Plus size={16} aria-hidden />New godown</Button></div>}
      {data["all-godowns"]!.map((g) => (
        <Panel
          key={g.id} title={`${g.godown_code} · ${g.godown_name}${g.is_active ? "" : " (switched off)"}`} note={`${g.site_address ?? "No address yet"} · ${g.has_guard ? "Security clears the gate" : "No guard: Dispatch clears the gate"}`}
          action={me.is_head && <><Button onClick={() => edit(g)}>Change</Button><Button onClick={() => addBay(g)}><Plus size={16} aria-hidden />New bay</Button></>}
        >
          <Table head={["Bay code", "Name", ""]} empty="No bays yet. Stock can only be put in a bay.">
            {data["all-bays"]!.filter((b) => b.godown_id === g.id).map((b) => (
              <tr key={b.id}>
                <td className="font-medium">{b.sub_location_code}</td>
                <td>{b.name}<Off r={b} /></td>
                <td className="text-right">{me.is_head && <Button small onClick={() => editBay(b)}>Change</Button>}</td>
              </tr>
            ))}
          </Table>
        </Panel>
      ))}
    </>
  );
}

function TemporaryPassword({ username, password }: { username: string; password: string }) {
  return (
    <>
      <p className="text-soft">Give these to the person yourself. This is the only time the password is shown, and they must choose their own at the first sign-in.</p>
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 rounded-xl bg-page p-4 text-base">
        <dt className="text-soft">Username</dt><dd className="font-semibold">{username}</dd>
        <dt className="text-soft">Temporary password</dt><dd className="font-semibold tracking-wide">{password}</dd>
      </dl>
      <div className="mt-3"><Button onClick={() => void navigator.clipboard.writeText(`Username: ${username}\nTemporary password: ${password}`)}><Copy size={16} aria-hidden />Copy both</Button></div>
    </>
  );
}

function People({ data, open }: ScreenProps) {
  const { me } = useMe();
  const position = (initial?: string): Field => ({ name: "positionId", label: "Position", type: "select", initial, options: data.positions!.map((p) => ({ value: p.id, label: p.position_name })) });
  const add = () => open({ title: "New person", action: "core/add-user", button: "Add", done: "Person added", fields: [{ name: "name", label: "Name" }, position()], body: (v) => v });
  const edit = (u: Row) =>
    open({
      title: `Change ${u.name}`, action: "core/edit-user", button: "Save", done: "Person saved", about: "Past entries keep the position held at the time.",
      fields: [{ name: "name", label: "Name", initial: u.name }, position(u.position_id), inUse(u)], body: (v) => ({ ...onOff(v), id: u.id }),
    });
  const signIn = (u: Row) => {
    let username = "";
    open({
      title: u.username ? `New password for ${u.name}` : `Give ${u.name} a sign-in`, action: "auth/give-sign-in", button: u.username ? "Make a new password" : "Create sign-in", done: `Sign-in for ${u.name}`,
      about: u.username ? "They get a new temporary password and are signed out everywhere. Their old password stops working." : "They get a username and a temporary password.",
      fields: [{ name: "username", label: "Username", initial: u.username ?? u.name.toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.|\.$/g, ""), hint: "Letters, numbers, dots or dashes, with no spaces." }],
      body: (v) => ({ userId: u.id, username: (username = v.username!.trim().toLowerCase()) }),
      after: (password) => <TemporaryPassword username={username} password={String(password)} />,
    });
  };
  useStart({ person: me.is_management && add });
  return (
    <Panel action={me.is_management && <Button tone="main" onClick={add}><Plus size={16} aria-hidden />New person</Button>}>
      <Table head={["Name", "Position", "Username", "Last signed in", ""]} empty="Nobody yet.">
        {data["all-users"]!.map((u) => (
          <tr key={u.id}>
            <td className="font-medium">{u.name}<Off r={u} /></td>
            <td>{u.position_name}</td>
            <td>{u.username ? <>{u.username}{u.is_paused ? <span className="ml-2"><Badge tone="bad">Paused: wrong tries</Badge></span> : u.is_temporary && <span className="ml-2"><Badge tone="warn">Temporary password</Badge></span>}</> : <span className="text-soft">Cannot sign in</span>}</td>
            <td className="whitespace-nowrap">{u.last_sign_in ? time(u.last_sign_in) : <span className="text-soft">Never</span>}</td>
            <td>
              {me.is_management && (
                <div className="flex justify-end gap-1.5">
                  {!u.username && u.is_active && <Button small onClick={() => signIn(u)}>Give sign-in</Button>}
                  <More of={u.name} items={[{ label: "Change name or position", icon: Pencil, onClick: () => edit(u) }, ...(u.username && u.is_active && u.id !== me.id ? [{ label: "New password", icon: KeyRound, onClick: () => signIn(u) }] : [])]} />
                </div>
              )}
            </td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}

function Positions({ data, open }: ScreenProps) {
  const { me } = useMe();
  const pools = data.pools!.map((p) => ({ value: p.code as string, label: p.name as string }));
  const edit = (p: Row) =>
    open({
      title: p.position_name, action: "core/edit-position", button: "Save", done: `${p.position_name} saved`,
      fields: [
        { name: "pools", label: "Keeps these pools", type: "checks", options: pools, initial: p.pools_handled.join(",") },
        { name: "canReleaseQc", label: "Decides for QC", type: "select", initial: String(p.can_release_qc), options: [{ value: "false", label: "No" }, { value: "true", label: "Yes, can clear, hold and reject" }] },
      ],
      body: (v) => ({ id: p.id, pools: v.pools ? v.pools.split(",") : [], canReleaseQc: v.canReleaseQc === "true" }),
    });
  return (
    <Panel>
      <Table head={["Position", "Keeps", "Can approve", "Decides for QC", ""]} empty="No positions.">
        {data.positions!.map((p) => (
          <tr key={p.id}>
            <td className="font-medium">{p.position_name}</td>
            <td>{pools.filter((x) => p.pools_handled.includes(x.value)).map((x) => x.label).join(", ") || <span className="text-soft">None</span>}</td>
            <td>{p.is_management ? "Yes, as Management" : p.is_head ? "Yes, as a head" : "No"}</td>
            <td>{p.can_release_qc ? "Yes" : "No"}</td>
            <td className="text-right">{me.is_management && <Button small onClick={() => edit(p)}>Change</Button>}</td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}

const screens: Screen[] = [
  { name: "Items", Component: Items, lists: ["core/all-items"] },
  { name: "Godowns", Component: Godowns, lists: ["core/all-godowns", "core/all-bays"] },
  { name: "Washing categories", Component: WashingCategories, lists: ["core/all-washing-categories"] },
  { name: "Job workers", Component: JobWorkers, lists: ["core/all-job-workers"] },
  { name: "People", Component: People, lists: ["core/all-users", "core/positions"] },
  { name: "Positions", Component: Positions, lists: ["core/positions", "core/pools"] },
];
export const SetupModule = () => <ModulePage code="setup" screens={screens} />;
