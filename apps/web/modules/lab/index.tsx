"use client";
// The Lab module (docs/lab-design.md). Requests and their tests are in requests.tsx; this file puts the screens
// together and holds the three for running the lab: the queue, the parameters and the tests.
import { ArrowDown, ArrowUp, Pencil, Plus } from "lucide-react";
import { time, type Row } from "../../shared/lib";
import { ModulePage, useStart, type Screen, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, More, Panel, Table, useFind, type Field } from "../../shared/ui";
import { labDecides, labDesk } from "../registry";
import { howOf, lotOf, num, specOf } from "./common";
import { MyTests, Requests } from "./requests";

const mins = (n: number) => (n < 60 ? `${n} min` : `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ""}`);

function Queue({ data, run, go }: ScreenProps) {
  const { me } = useMe();
  const people = [...new Map(data["lab-queue"]!.map((t) => [t.operator_id as string, t.operator as string])).entries()];
  if (people.length === 0) return <Panel><p className="px-4 py-10 text-center text-soft">No test is waiting for an operator.</p></Panel>;
  return people.map(([id, name]) => {
    const rows = data["lab-queue"]!.filter((t) => t.operator_id === id);
    return (
      <Panel key={id} title={name} note={`${rows.length} ${rows.length === 1 ? "test" : "tests"}, ${mins(rows.reduce((n, t) => n + t.test_minutes + t.clean_minutes, 0))} with cleaning`}>
        <Table head={["No.", "Test", "Material", "Request", "Minutes", ""]} empty="">
          {rows.map((t, i) => (
            <tr key={t.id}>
              <td className="font-semibold">{i + 1}</td>
              <td className="font-medium">{t.test}{t.started_at && <span className="ml-2"><Badge tone="good">Running since {time(t.started_at)}</Badge></span>}</td>
              <td>{t.item_name}<span className="block text-xs text-soft">{lotOf(t) && `Lot ${lotOf(t)}`}</span></td>
              <td><button type="button" className="font-medium text-brand hover:underline" onClick={() => go("Requests", t.request_no)}>{t.request_no}</button></td>
              <td>{t.test_minutes}{t.clean_minutes > 0 && ` + ${t.clean_minutes} cleaning`}</td>
              <td>{labDesk(me) && rows.length > 1 && (
                <div className="flex justify-end gap-1.5">
                  <Button small aria-label={`Move ${t.test} of ${t.request_no} up`} disabled={i === 0} onClick={() => run("lab/move", { id: t.id, up: true }, "Moved up")}><ArrowUp size={15} aria-hidden /></Button>
                  <Button small aria-label={`Move ${t.test} of ${t.request_no} down`} disabled={i === rows.length - 1} onClick={() => run("lab/move", { id: t.id, up: false }, "Moved down")}><ArrowDown size={15} aria-hidden /></Button>
                </div>)}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
    );
  });
}

// ----------------------------------------------------------------- parameters

const TYPES = [
  { value: "target", label: "Target ± tolerance" }, { value: "range", label: "From … to" }, { value: "max", label: "Maximum" }, { value: "min", label: "Minimum" },
  { value: "report", label: "Number, for information only" }, { value: "judged", label: "Judged by eye (Pass or Fail)" },
];

function Parameters({ data, open, go, record }: ScreenProps) {
  const { me } = useMe();
  const specs = (itemId: string) => data["lab-specs"]!.filter((s) => s.item_id === itemId);
  const [rows, find] = useFind(data["lab-items"]!, ["item_code", "item_name", "item_type"], "Find product or raw material");
  const item = record && data["lab-items"]!.find((i) => i.item_code === record);
  if (!item) {
    const sorted = [...rows].sort((a, b) => Number(specs(b.id).length > 0) - Number(specs(a.id).length > 0));
    return (
      <Panel action={find}>
        <Table head={["Item", "Type", "QC parameters", ""]} empty="Nothing matches.">
          {sorted.map((i) => {
            const own = specs(i.id);
            return (
              <tr key={i.id}>
                <td className="font-medium">{i.item_name}<span className="block text-xs font-normal text-soft">{i.item_code}</span></td>
                <td>{i.item_type}{i.filler_free && <span className="ml-2"><Badge tone="good">Filler free</Badge></span>}</td>
                <td>{own.length ? own.map((s) => s.test).join(", ") : <span className="text-soft">None. The Lab does not hold it up.</span>}</td>
                <td className="text-right"><Button small aria-label={`Parameters of ${i.item_name}`} onClick={() => go("QC parameters", i.item_code)}>{own.length || !labDesk(me) ? "Open" : "Set"}</Button></td>
              </tr>
            );
          })}
        </Table>
      </Panel>
    );
  }

  const own = specs(item.id);
  const fields = (s?: Row): Field[] => [
    { name: "type", label: "Type", type: "select", options: TYPES, initial: s?.spec_type },
    { name: "a", label: "Value", optional: true, initial: s ? num(s.target ?? s.low ?? s.high) : "", hint: "The target, the lowest value, or the one limit. Leave empty for a judged test." },
    { name: "b", label: "Tolerance, or highest value", optional: true, initial: s ? num(s.spec_type === "target" ? s.tolerance : s.spec_type === "range" ? s.high : null) : "", hint: "Only for Target ± tolerance and From … to." },
    { name: "expected", label: "What a pass looks like", optional: true, initial: s?.expected ?? "", hint: "For a judged test, for example Matches the standard." },
    { name: "condition", label: "Test condition", optional: true, initial: s?.condition ?? "", hint: "For example 190 °C / 2.16 kg." },
    { name: "dosage", label: "Dosage and base polymer", optional: true, initial: s?.dosage ?? "", hint: "For example 2% in LDPE." },
  ];
  const left = data["lab-tests"]!.filter((t) => t.is_active && !own.some((s) => s.test_id === t.id));
  const add = () => open({
    title: `Add a test to ${item.item_name}`, action: "lab/save-spec", button: "Save", done: "QC parameter saved",
    about: left.length ? undefined : "Every test is already here. A new kind of test is added on Lab → Tests.",
    fields: [{ name: "testId", label: "Test", type: "select", options: left.map((t) => ({ value: t.id, label: t.unit ? `${t.name}, ${t.unit}` : t.name })) }, ...fields()],
    body: (v) => ({ ...v, itemId: item.id, active: true }),
  });
  const change = (s: Row) => open({
    title: `${s.test} of ${item.item_name}`, about: "Requests raised from now on use the new figures. Those already raised keep the old ones.",
    action: "lab/save-spec", button: "Save", done: "QC parameter saved", fields: fields(s), body: (v) => ({ ...v, itemId: item.id, testId: s.test_id, active: true }),
  });
  const remove = (s: Row) => open({
    title: `Take ${s.test} off ${item.item_name}`, danger: true, about: "New requests will not have this test. Old reports do not change.", action: "lab/save-spec", button: "Take off", done: "Taken off", fields: [],
    body: () => ({ itemId: item.id, testId: s.test_id, type: s.spec_type, a: num(s.target ?? s.low ?? s.high), b: num(s.spec_type === "target" ? s.tolerance : s.high), expected: s.expected, condition: s.condition, dosage: s.dosage, active: false }),
  });
  const fillerFree = () => open({
    title: item.filler_free ? `${item.item_name} is not filler free` : `Declare ${item.item_name} filler free`,
    about: item.filler_free ? "New reports will leave the Filler Free certification out." : "Every new report of this product will carry the Filler Free certification to the customer.",
    action: "lab/set-filler-free", button: "Save", done: "Saved", fields: [], body: () => ({ itemId: item.id, fillerFree: !item.filler_free }),
  });
  return (
    <Panel title={item.item_name} note={`${item.item_code}. Filler free: ${item.filler_free ? "Yes, and reports say so" : "No"}.`} action={<>
      <Button onClick={() => go("QC parameters")}>All items</Button>
      {labDecides(me) && item.item_type === "FG" && <Button onClick={fillerFree}>Change filler free</Button>}
      {labDesk(me) && <Button tone="main" onClick={add}><Plus size={16} aria-hidden />Add a test</Button>}
    </>}>
      <Table head={["Test", "Must be", "Condition", "Changed", ""]} empty="No QC parameters yet. Until there are, the Lab does not hold this item up.">
        {own.map((s) => (
          <tr key={s.id}>
            <td className="font-medium">{s.test}{s.method && <span className="block text-xs font-normal text-soft">{s.method}</span>}</td>
            <td className="font-semibold whitespace-nowrap">{specOf(s)}</td>
            <td>{howOf(s) || "–"}</td>
            <td className="whitespace-nowrap">{time(s.changed_at)}<span className="block text-xs text-soft">{s.changed_by_name}</span></td>
            <td>{labDesk(me) && <div className="flex justify-end gap-2"><Button small onClick={() => change(s)}><Pencil size={14} aria-hidden />Change</Button><More of={s.test} items={[{ label: "Take off", onClick: () => remove(s) }]} /></div>}</td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}

// ---------------------------------------------------------------------- tests

function Tests({ data, open }: ScreenProps) {
  const { me } = useMe();
  const fields = (t?: Row): Field[] => [
    { name: "name", label: "Test or machine", initial: t?.name ?? "" },
    { name: "kind", label: "Result", type: "select", options: [{ value: "number", label: "A number" }, { value: "judged", label: "Judged by eye: Pass or Fail" }], initial: t?.kind },
    { name: "unit", label: "Unit", optional: true, initial: t?.unit ?? "", hint: "For example g/10 min or %." },
    { name: "method", label: "Test method", optional: true, initial: t?.method ?? "", hint: "Printed on the report, for example ASTM D1238." },
    { name: "testMinutes", label: "Minutes for one test", type: "bags", initial: t ? String(t.test_minutes) : "" },
    { name: "cleanMinutes", label: "Minutes to clean after it", type: "bags", initial: t ? String(t.clean_minutes) : "0" },
    { name: "operators", label: "Operators who may do it", type: "checks", optional: true, initial: t?.operators.map((o: Row) => o.id).join(",") ?? "",
      options: data["lab-operators"]!.map((o) => ({ value: o.id, label: o.name })), hint: "A test can only be given to these people." },
  ];
  const body = (v: Record<string, string>) => ({ ...v, operators: v.operators ? v.operators.split(",") : [] });
  const create = () => open({ title: "New lab test", action: "lab/save-test", button: "Save", done: "Test added", fields: fields(), body: (v) => ({ ...body(v), id: null, active: true }) });
  const change = (t: Row) => open({
    title: `Change ${t.name}`, action: "lab/save-test", button: "Save", done: "Test saved",
    fields: [...fields(t), { name: "active", label: "In use", type: "select", options: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }], initial: t.is_active ? "yes" : "no" }],
    body: ({ active, ...v }) => ({ ...body(v), id: t.id, active: active === "yes" }),
  });
  useStart({ test: labDesk(me) && create });
  return (
    <Panel action={labDesk(me) && <Button tone="main" onClick={create}><Plus size={16} aria-hidden />New test</Button>}>
      <Table head={["Test", "Result", "Minutes", "Operators", { n: "Items" }, ""]} empty="No tests yet. Add the machines and tests of the lab first.">
        {data["lab-tests"]!.map((t) => (
          <tr key={t.id} className={t.is_active ? "" : "text-soft"}>
            <td className="font-medium">{t.name}{!t.is_active && <span className="ml-2"><Badge>Not in use</Badge></span>}{t.method && <span className="block text-xs font-normal text-soft">{t.method}</span>}</td>
            <td>{t.kind === "judged" ? "Pass or Fail" : t.unit ?? "Number"}</td>
            <td className="whitespace-nowrap">{t.test_minutes}{t.clean_minutes > 0 && ` + ${t.clean_minutes} cleaning`}</td>
            <td>{t.operators.length ? t.operators.map((o: Row) => o.name).join(", ") : <Badge tone="warn">Nobody yet</Badge>}</td>
            <td className="num">{t.used_by}</td>
            <td className="text-right">{labDesk(me) && <Button small aria-label={`Change ${t.name}`} onClick={() => change(t)}><Pencil size={14} aria-hidden />Change</Button>}</td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}

const screens: Screen[] = [
  { name: "Requests", Component: Requests, lists: ["lab/lab-requests", "lab/lab-lots", "lab/lab-quarantine", "lab/lab-items", "lab/lab-tests"] },
  { name: "My tests", Component: MyTests, lists: ["lab/my-tests"] },
  { name: "Queue", Component: Queue, lists: ["lab/lab-queue"] },
  { name: "QC parameters", Component: Parameters, lists: ["lab/lab-items", "lab/lab-specs", "lab/lab-tests"] },
  { name: "Tests", Component: Tests, lists: ["lab/lab-tests", "lab/lab-operators"] },
];

export const LabModule = () => <ModulePage code="lab" screens={screens} />;
