"use client";
// QC requests: the list, one request with its tests, and the operator's own tests.
import { ArrowLeft, Ban, Check, Lock, Pencil, Play, Plus, Printer, RotateCcw, Trash2, UserPlus } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { getList, isOneOf, kg, time, type Person, type Row } from "../../shared/lib";
import { useStart, type ScreenProps } from "../../shared/module-page";
import { useMe } from "../../shared/shell";
import { Badge, Button, More, Panel, Table, useFind, type Field } from "../../shared/ui";
import { asksProductionQc, asksPurchaseQc, labDecides, labDesk } from "../registry";
import { howOf, isOpen, lotOf, num, printable, resultOf, specOf, STAGE, Status } from "./common";

const NONE = "0"; // a select cannot hold an empty value and still be required
const releases = (p: Person) => isOneOf(p, "LAB_INCHARGE", "TECH_HEAD");

export function Requests(props: ScreenProps) {
  const r = props.record && props.data["lab-requests"]!.find((x) => x.request_no === props.record);
  return r ? <OneRequest {...props} r={r} /> : <RequestList {...props} />;
}

function RequestList({ data, open, go, record }: ScreenProps) {
  const { me } = useMe();
  const [all, setAll] = useState(!!record);
  const shown = data["lab-requests"]!.filter((r) => (all || isOpen(r) || (r.status === "failed" && !r.retested_by)) && (!record || r.lot_no === record));
  const [rows, find] = useFind(shown, ["request_no", "item_name", "item_code", "lot_no", "supplier", "reference", "raised_by_name"], "Find request, lot or product");
  const note: Field = { name: "remarks", label: "Remarks for the Lab", type: "note", optional: true };
  const qty: Field = { name: "qtyKg", label: "Quantity, kg", type: "kg", optional: true };
  const materials = data["lab-items"]!.map((i) => ({ value: i.id, label: `${i.item_code} · ${i.item_name}` }));

  const production = () => open({
    title: "Ask for Production QC", about: "The product and its tests come from the lot.", action: "lab/raise-request", button: "Send to the Lab", done: "Sent to the Lab",
    fields: [
      { name: "workOrderId", label: "Lot", type: "select", options: data["lab-lots"]!.map((w) => ({ value: w.id, label: `${w.lot_no} · ${w.item_name}` })), initial: data["lab-lots"]!.find((w) => w.lot_no === record)?.id },
      { name: "stage", label: "Stage", type: "select", options: [
        { value: "initial", label: "Initial: the first 5 to 10 kg" }, { value: "in_process", label: "In process: urgent" }, { value: "final", label: "Final: the lot is finished" }] },
      { name: "batchNo", label: "Batch", type: "bags", optional: true, initial: "1", hint: "1 is printed as /01." },
      qty, note,
    ],
    body: (v) => ({ ...v, kind: "production" }),
  });
  const purchase = () => open({
    title: "Ask for Purchase QC", about: "Goods received on Store → Goods inward ask by themselves, if the item has QC parameters.",
    action: "lab/raise-request", button: "Send to the Lab", done: "Sent to the Lab",
    fields: [
      { name: "lotId", label: "What is it", type: "select", options: [{ value: NONE, label: "A sample, before the supplier ships" },
        ...data["lab-quarantine"]!.map((l) => ({ value: l.id as string, label: `Lot ${l.lot_no} in Quarantine · ${l.item_name}` }))] },
      { name: "itemId", label: "Material", type: "select", options: materials, hint: "For a lot in Quarantine, the lot decides the material." },
      { name: "supplier", label: "Supplier", optional: true, hint: "Needed for a sample." },
      { name: "reference", label: "PO and supplier batch", optional: true }, qty, note,
    ],
    body: ({ lotId, ...v }) => (lotId === NONE ? { ...v, kind: "purchase", stage: "pre_shipment" } : { ...v, lotId, kind: "purchase", stage: "final_shipment" }),
  });
  const store = () => open({
    title: "Ask for Store QC", about: "Old, rejected or unknown material. Choose its tests on the request.", action: "lab/raise-request", button: "Send to the Lab", done: "Sent to the Lab",
    fields: [{ name: "itemId", label: "Material, as close as you know", type: "select", options: materials }, { name: "reference", label: "Lot or where it lies", optional: true }, qty, note],
    body: (v) => ({ ...v, kind: "store", stage: "check" }),
  });
  useStart({ production: asksProductionQc(me) && production, purchase: asksPurchaseQc(me) && purchase, store: labDecides(me) && store });

  return (
    <Panel note={record ? <>Requests of lot {record}. <button type="button" className="text-brand hover:underline" onClick={() => go("Requests")}>Show all</button></> : undefined} action={<>
      {find}
      {!record && <Button onClick={() => setAll(!all)}>{all ? "Only what is open" : "Show finished too"}</Button>}
      {labDecides(me) && <Button onClick={store}>Store QC</Button>}
      {asksPurchaseQc(me) && <Button tone={asksProductionQc(me) ? "plain" : "main"} onClick={purchase}>Purchase QC</Button>}
      {asksProductionQc(me) && <Button tone="main" onClick={production}><Plus size={16} aria-hidden />Production QC</Button>}
    </>}>
      <Table head={["Request", "For", "Material", "Tests done", "Status", ""]} empty={record ? "The Lab has not been asked about this lot yet." : data["lab-requests"]!.length ? "Nothing matches." : "No requests yet."}>
        {rows.map((r) => (
          <tr key={r.id} className={r.status === "cancelled" ? "text-soft" : ""}>
            <td className="font-medium whitespace-nowrap">{r.request_no}<span className="block text-xs font-normal text-soft">{time(r.raised_at)} · {r.raised_by_name}</span></td>
            <td>{STAGE[r.stage]}{r.supplier && <span className="block text-xs text-soft">{r.supplier}</span>}</td>
            <td>{r.item_name}<span className="block text-xs text-soft">{[lotOf(r) && `Lot ${lotOf(r)}`, r.reference].filter(Boolean).join(" · ")}</span></td>
            <td className="whitespace-nowrap">{r.tests ? `${r.done} of ${r.tests}` : "No tests yet"}</td>
            <td><Status r={r} />{r.retested_by_no && <span className="block text-xs text-soft">Retested: {r.retested_by_no}</span>}</td>
            <td className="text-right"><Button small aria-label={`Open ${r.request_no}`} tone={labDesk(me) && ["received", "review"].includes(r.status) ? "main" : "plain"} onClick={() => go("Requests", r.request_no)}>
              {labDesk(me) && r.status === "received" ? "Allocate" : labDecides(me) && r.status === "review" ? "Review" : "Open"}</Button></td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}

// ---------------------------------------------------------------- one request

const verdictField = (t: Row, initial: string): Field =>
  ({ name: `v${t.id}`, label: `${t.test}: ${specOf(t)}`, type: "select", options: [{ value: NONE, label: "Not yet" }, { value: "pass", label: "Pass" }, { value: "fail", label: "Fail" }], initial });
const asResult = (t: Row, v: string | undefined) => (t.spec_type === "judged" ? { value: null, ok: v === NONE ? null : v } : { value: v, ok: null });
const was = (v: boolean | null) => (v == null ? NONE : v ? "pass" : "fail");

function OneRequest({ r, data, open, go }: ScreenProps & { r: Row }) {
  const { me } = useMe();
  const [tests, setTests] = useState<Row[]>();
  const [failed, setFailed] = useState<string>();
  // The list is loaded again after every save, and the tests with it.
  useEffect(() => void getList(`lab/request-tests?id=${r.id}`).then(setTests, (e: Error) => setFailed(e.message)), [r]);
  if (failed) return <p role="alert" className="rounded-lg bg-bad-soft px-4 py-3 text-bad">{failed}</p>;
  if (!tests) return <p className="p-8 text-center text-soft">Loading…</p>;

  const live = isOpen(r);
  const about = <>{r.item_name}{lotOf(r) && `, lot ${lotOf(r)}`}. {STAGE[r.stage]}.</>;
  const operators = (t: Row): Row[] => data["lab-tests"]!.find((x) => x.id === t.test_id)?.operators ?? [];
  const togive = tests.filter((t) => !t.done_at);
  const nobody = togive.filter((t) => operators(t).length === 0);

  const allocate = () => open({
    title: `Allocate ${r.request_no}`, action: "lab/allocate", button: "Allocate", done: "Allocated. The operators see it now",
    about: <>{about} Each test goes to the end of that operator&apos;s queue.{nobody.length > 0 && <b> Nobody is listed yet for {nobody.map((t) => t.test).join(", ")}. Add them on Lab → Tests.</b>}</>,
    fields: togive.filter((t) => operators(t).length).map((t): Field => ({
      name: `v${t.id}`, label: t.test, type: "select", initial: t.operator_id ?? operators(t)[0]!.id,
      options: [...(t.operator_id ? [] : [{ value: NONE, label: "Not yet" }]), ...operators(t).map((o) => ({ value: o.id as string, label: o.name as string }))],
    })),
    body: (v) => ({ tests: togive.filter((t) => v[`v${t.id}`] && v[`v${t.id}`] !== NONE).map((t) => ({ id: t.id, operatorId: v[`v${t.id}`] })) }),
  });
  const readings = () => open({
    title: `Final readings of ${r.request_no}`, about: <>{about} What the operator entered is filled in. Check each one against the instrument report.</>,
    action: "lab/set-readings", button: "Save final readings", done: "Final readings saved. Lock the report when all are right",
    fields: tests.map((t): Field => {
      const said = [t.operator_note && `${t.operator}: “${t.operator_note}”`, t.recent && `Last results: ${t.recent}`].filter(Boolean).join(". ");
      return t.spec_type === "judged"
        ? { ...verdictField(t, was(t.final_ok ?? t.operator_ok)), hint: said || undefined }
        : { name: `v${t.id}`, label: `${t.test}: ${specOf(t)}`, optional: true, initial: num(t.final_value ?? t.operator_value), hint: said || undefined };
    }),
    body: (v) => ({ tests: tests.map((t) => ({ id: t.id, ...asResult(t, v[`v${t.id}`]) })).filter((t) => t.value?.trim() || t.ok) }),
  });
  const lock = () => {
    const bad = tests.filter((t) => t.passed === false);
    open({
      title: `Lock ${r.request_no}`, danger: bad.length > 0, action: "lab/lock", button: bad.length ? "Lock as Failed" : "Lock as Passed", done: bad.length ? "Locked: Failed" : "Locked: Passed",
      about: <>{about} {bad.length ? <b className="text-bad">Outside the limits: {bad.map((t) => t.test).join(", ")}. The report will be Failed.</b> : "Every reading is within its limits."} After this, others see the readings, and a change needs a reason that is kept.</>,
      fields: [{ name: "retainedAt", label: "Retained sample kept at", optional: true, hint: "For example Rack 3, box 12." }], body: (v) => ({ ...v, id: r.id }),
    });
  };
  const addTest = () => open({
    title: `Add a test to ${r.request_no}`, about, action: "lab/add-test", button: "Add", done: "Test added",
    fields: [{ name: "testId", label: "Test", type: "select", options: data["lab-tests"]!.filter((x) => x.is_active && !tests.some((t) => t.test_id === x.id)).map((x) => ({ value: x.id, label: x.name })) },
      { name: "condition", label: "Condition", optional: true, hint: "Leave empty to use the product's own." }],
    body: (v) => ({ ...v, requestId: r.id }),
  });
  /** A form that only asks why. */
  const because = (title: string, action: string, button: string, done: string, body: object, why: ReactNode = about, label = "Reason") => () =>
    open({ title, about: why, action, button, done, danger: true, fields: [{ name: "reason", label, type: "note" }], body: (v) => ({ ...body, reason: v.reason }) });
  const drop = (t: Row) => because(`Take ${t.test} off ${r.request_no}`, "lab/drop-test", "Take off", "Test taken off", { id: t.id });
  const release = because(`Release ${r.request_no} on deviation`, "lab/release", "Release", "Released on deviation", { id: r.id },
    <>{about} It stays outside the limits. The material may go ahead, and the report will say &ldquo;Accepted on deviation&rdquo; beside the measured values.</>, "Why it may go ahead");
  const cancel = because(`Cancel ${r.request_no}`, "lab/cancel", "Cancel the request", "Cancelled", { id: r.id });
  const retest = () => open({
    title: `Retest ${r.request_no}`, about: <>{about} A new request with the same tests. This one stays as it is.</>, action: "lab/retest", button: "Ask for the retest", done: "Retest sent to the Lab",
    fields: [{ name: "remarks", label: "What was corrected, or why the result is doubted", type: "note" }], body: (v) => ({ ...v, id: r.id }),
  });
  const correct = (t: Row) => open({
    title: `Correct the reading of ${t.test}`, action: "lab/correct-reading", button: "Correct", done: "Corrected. The old reading is kept", danger: true,
    about: <>Only for a reading that was typed or read wrongly. The report will say it was revised. If the material itself is outside the limits, use Retest or Release on deviation.</>,
    fields: [t.spec_type === "judged" ? { name: `v${t.id}`, label: "Right result", type: "select", initial: t.final_ok ? "fail" : "pass", options: [{ value: "pass", label: "Pass" }, { value: "fail", label: "Fail" }] }
      : { name: `v${t.id}`, label: `Right reading${t.unit ? `, ${t.unit}` : ""}`, hint: `It says ${num(t.final_value)}. It must be ${specOf(t)}.` }, { name: "reason", label: "What went wrong", type: "note" }],
    body: (v) => ({ id: t.id, reason: v.reason, ...asResult(t, v[`v${t.id}`]) }),
  });

  const mayRetest = r.status === "failed" && !r.retested_by
    && (labDecides(me) || (r.kind === "production" && isOneOf(me, "PRODUCTION", "PROD_HEAD")) || (r.kind === "purchase" && isOneOf(me, "PURCHASE")));
  const decides = live && labDecides(me) && tests.length > 0;
  const allFinal = tests.length > 0 && tests.every((t) => t.finalised_at);
  const other = (no: string) => <button type="button" className="text-brand hover:underline" onClick={() => go("Requests", no)}>{no}</button>;
  const facts: [string, ReactNode][] = [
    ["Material", r.item_name], ["Lot", lotOf(r)], ["For", STAGE[r.stage]], ["Supplier", r.supplier], ["Reference", r.reference], ["Quantity", r.qty_kg && `${kg(r.qty_kg)} kg`],
    ["Asked by", `${r.raised_by_name}, ${time(r.raised_at)}`], ["Locked by", r.locked_at && `${r.locked_by_name}, ${time(r.locked_at)}`], ["Retained sample", r.retained_at], ["Remarks", r.remarks],
    ["Retest of", r.retest_of_no && other(r.retest_of_no)], ["Retested as", r.retested_by_no && other(r.retested_by_no)],
    ["Released by", r.released_at && `${r.released_by_name}, ${time(r.released_at)}: ${r.release_reason}`], ["Cancelled because", r.cancel_reason],
  ];
  const changes = tests.flatMap((t) => ((t.corrections ?? []) as Row[]).map((c): Row => ({ ...c, t })));
  return (
    <>
      <Panel title={r.request_no} action={<>
        <Button onClick={() => go("Requests")}><ArrowLeft size={16} aria-hidden />All requests</Button>
        {live && labDesk(me) && togive.length > 0 && <Button tone={r.status === "received" ? "main" : "plain"} onClick={allocate}><UserPlus size={16} aria-hidden />Allocate</Button>}
        {decides && <Button tone={r.status === "review" && !allFinal ? "main" : "plain"} onClick={readings}><Pencil size={16} aria-hidden />Final readings</Button>}
        {decides && <Button tone={allFinal ? "main" : "plain"} disabled={!allFinal} onClick={lock}><Lock size={16} aria-hidden />Lock</Button>}
        {mayRetest && <Button onClick={retest}><RotateCcw size={16} aria-hidden />Retest</Button>}
        {r.status === "failed" && !r.retested_by && releases(me) && <Button tone="danger" onClick={release}>Release on deviation</Button>}
        {printable(r) && me.position_code !== "LAB_OPERATOR" && <a href={`/lab/report/${r.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-brand bg-brand px-3.5 py-2 font-medium text-white hover:bg-brand-deep"><Printer size={16} aria-hidden />QC report</a>}
        {live && labDecides(me) && <More of={r.request_no} items={[{ label: "Add a test", icon: Plus, onClick: addTest }, ...(r.retest_of || tests.some((t) => t.done_at) ? [] : [{ label: "Cancel the request", icon: Ban, onClick: cancel }])]} />}
      </>}>
        <div className="grid gap-3 px-4 py-4">
          <p><Status r={r} />{r.revision > 0 && <span className="ml-2"><Badge>Revision {r.revision}</Badge></span>}</p>
          <dl className="grid gap-x-8 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
            {facts.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt className="text-xs text-soft">{k}</dt><dd className="font-medium">{v}</dd></div>)}
          </dl>
        </div>
      </Panel>
      <Panel title="Tests" note={live && !labDesk(me) ? "Readings show here once the Lab has locked the report." : undefined}>
        <Table head={["Test", "Must be", "Operator", "Operator's reading", "Final reading", ""]} empty={labDecides(me) && live ? "This item has no QC parameters. Add the tests from the menu above." : "No tests to show."}>
          {tests.map((t) => (
            <tr key={t.id}>
              <td className="font-medium">{t.test}<span className="block text-xs font-normal text-soft">{[howOf(t), t.method].filter(Boolean).join(" · ")}</span></td>
              <td className="whitespace-nowrap">{specOf(t)}</td>
              <td>{t.operator ?? <span className="text-soft">Nobody yet</span>}
                <span className="block text-xs text-soft">{t.done_at ? `Done ${time(t.done_at)}` : t.started_at ? `Started ${time(t.started_at)}` : t.operator ? "Not started" : ""}</span></td>
              <td>{resultOf(t, t.operator_value, t.operator_ok) || (t.done_at && labDesk(me) ? <span className="text-soft">Test done</span> : "–")}{t.operator_note && <span className="block text-xs text-soft">{t.operator_note}</span>}</td>
              <td className="font-semibold whitespace-nowrap">{t.finalised_at ? <>{resultOf(t, t.final_value, t.final_ok)} {t.passed != null && t.spec_type !== "judged" && <Badge tone={t.passed ? "good" : "bad"}>{t.passed ? "Pass" : "Fail"}</Badge>}</> : "–"}</td>
              <td className="text-right">
                {live && labDecides(me) && !t.done_at && <More of={t.test} items={[{ label: "Take this test off", icon: Trash2, onClick: drop(t) }]} />}
                {["passed", "failed"].includes(r.status) && !r.retested_by && releases(me) && <More of={t.test} items={[{ label: "Correct the reading", icon: Pencil, onClick: () => correct(t) }]} />}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      {changes.length > 0 && (
        <Panel title="Corrections" note="Kept for good. The printed report shows the right reading and the revision number.">
          <Table head={["Revision", "Test", "From", "To", "Reason", "By"]} empty="">
            {changes.map((c) => (
              <tr key={`${c.t.id}-${c.revision}`}><td>{c.revision}</td><td>{c.t.test}</td><td>{resultOf(c.t, c.old_value, c.old_ok)}</td><td className="font-semibold">{resultOf(c.t, c.new_value, c.new_ok)}</td>
                <td>{c.reason}</td><td className="whitespace-nowrap">{c.by}<span className="block text-xs text-soft">{time(c.at)}</span></td></tr>
            ))}
          </Table>
        </Panel>
      )}
    </>
  );
}

// --------------------------------------------------------- the operator's screen

function Clock({ since, of }: { since: string; of: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 10_000); return () => clearInterval(t); }, []);
  const gone = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60_000));
  return <p className={gone > of ? "font-semibold text-warn" : "font-semibold text-brand"}>{gone} of {of} min</p>;
}

export function MyTests({ data, open, run }: ScreenProps) {
  const rows = data["my-tests"]!;
  const todo = rows.filter((t) => !t.done_at), done = rows.filter((t) => t.done_at);
  const finish = (t: Row) => open({
    title: `${t.test}, ${t.item_name}`, about: <>It must be <b>{specOf(t)}</b>. The Lab Incharge gives the final reading.</>, action: "lab/finish-test", button: "Test done", done: "Saved. The Lab Incharge has it",
    fields: [
      t.spec_type === "judged" ? { ...verdictField(t, was(t.operator_ok)), label: "What you see" }
        : { name: `v${t.id}`, label: `Reading${t.unit ? `, ${t.unit}` : ""}`, optional: true, initial: num(t.operator_value), hint: "Leave empty if you hand in the printed report instead." },
      { name: "note", label: "Note", optional: true, initial: t.operator_note ?? "" },
    ],
    body: (v) => ({ id: t.id, note: v.note, ...asResult(t, v[`v${t.id}`]) }),
  });
  return (
    <>
      {todo.length === 0 && <Panel><p className="px-4 py-10 text-center text-soft">No test is waiting for you.</p></Panel>}
      <ol className="grid gap-4 lg:grid-cols-2">
        {todo.map((t, i) => (
          <li key={t.id} className={`rounded-xl bg-panel p-4 shadow-[0_1px_4px_rgb(35_20_54/0.1)] ${t.started_at ? "outline-2 outline-brand" : ""}`}>
            <div className="flex items-start justify-between gap-3">
              <div><p className="text-xs text-soft">No. {i + 1} · {t.request_no} · {STAGE[t.stage]}</p><h2 className="text-lg font-semibold">{t.test}</h2></div>
              {t.stage === "in_process" && <Badge tone="bad">Urgent</Badge>}
            </div>
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
              <dt className="text-soft">Material</dt><dd className="font-medium">{t.item_name}</dd>
              {lotOf(t) && <><dt className="text-soft">Lot</dt><dd className="font-medium">{lotOf(t)}</dd></>}
              <dt className="text-soft">Must be</dt><dd className="font-semibold">{specOf(t)}</dd>
              {t.condition && <><dt className="text-soft">Condition</dt><dd>{t.condition}</dd></>}
              {t.dosage && <><dt className="text-soft">Dosage</dt><dd>{t.dosage}</dd></>}
              <dt className="text-soft">Time</dt><dd>{t.test_minutes} min{t.clean_minutes > 0 && `, then ${t.clean_minutes} min cleaning`}</dd>
            </dl>
            <div className="mt-4 flex items-center justify-between gap-3">
              {t.started_at ? <Clock since={t.started_at} of={t.test_minutes} /> : <span />}
              {t.started_at
                ? <Button tone="main" className="px-6 py-3" onClick={() => finish(t)}><Check size={18} aria-hidden />Done</Button>
                : <Button tone="main" className="px-6 py-3" onClick={() => run("lab/start-test", { id: t.id }, `${t.test} started`)}><Play size={18} aria-hidden />Start</Button>}
            </div>
          </li>
        ))}
      </ol>
      {done.length > 0 && (
        <Panel title="Done" note="You can change a reading until the Lab Incharge gives the final one.">
          <Table head={["Test", "Material", "Your reading", "Done", ""]} empty="">
            {done.map((t) => (
              <tr key={t.id}><td className="font-medium">{t.test}<span className="block text-xs font-normal text-soft">{t.request_no}</span></td><td>{t.item_name}<span className="block text-xs text-soft">{lotOf(t) && `Lot ${lotOf(t)}`}</span></td>
                <td>{resultOf(t, t.operator_value, t.operator_ok) || "Printed report handed in"}</td><td className="whitespace-nowrap">{time(t.done_at)}</td>
                <td className="text-right">{isOpen({ status: t.request_status }) && <Button small onClick={() => finish(t)}>Change</Button>}</td></tr>
            ))}
          </Table>
        </Panel>
      )}
    </>
  );
}
