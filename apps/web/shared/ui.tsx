"use client";
import { ChevronDown, ChevronLeft, MoreHorizontal, Plus, Search, X, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type FormEvent, type ReactNode } from "react";
import { act, ApiError, type Row } from "./lib";
import { DateField, inputClass, Select } from "./pickers";

type Tone = "plain" | "main" | "danger";
const tones: Record<Tone, string> = {
  plain: "border-line bg-panel text-ink hover:border-soft/50 hover:bg-page",
  main: "border-brand bg-brand text-white hover:bg-brand-deep",
  danger: "border-bad/35 bg-panel text-bad hover:bg-bad-soft",
};
export function Button({ tone = "plain", small, className = "", ...rest }: { tone?: Tone; small?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...rest}
      className={`inline-flex items-center gap-1.5 border font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50 ${small ? "rounded-lg px-2.5 py-1 text-[0.8125rem] max-sm:py-2" : "rounded-[0.625rem] px-4 py-2"} ${tones[tone]} ${className}`}
    />
  );
}

/** A button that opens a short list of choices. It lies above everything, so a scrolling table cannot cut it off. */
export type Choice = { label: string; icon?: LucideIcon; onClick: () => void };
export function Menu({ label, button, className, items }: { label: string; button: ReactNode; className: string; items: Choice[] }) {
  const id = useId();
  const at = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const place = () => {
    const b = at.current!.getBoundingClientRect(), l = list.current!;
    const below = b.bottom + 4 + l.offsetHeight < window.innerHeight;
    l.style.top = `${below ? b.bottom + 4 : Math.max(8, b.top - 4 - l.offsetHeight)}px`;
    l.style.left = `${Math.max(8, Math.min(b.right - l.offsetWidth, window.innerWidth - l.offsetWidth - 8))}px`;
  };
  return (
    <>
      <button ref={at} type="button" aria-label={label} popoverTarget={id} className={className}>{button}</button>
      <div ref={list} id={id} popover="auto" onToggle={(e) => e.newState === "open" && place()} className="m-0 min-w-48 rounded-xl border border-line bg-panel p-1.5 text-sm text-ink shadow-lg">
        {items.map((i) => (
          <button key={i.label} type="button" onClick={() => { list.current?.hidePopover(); i.onClick(); }} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left font-medium hover:bg-page max-sm:py-3">
            {i.icon && <i.icon size={16} aria-hidden className="text-soft" />}{i.label}
          </button>
        ))}
      </div>
    </>
  );
}
/** The less used actions of a row. */
export const More = ({ of, items }: { of: string; items: Choice[] }) =>
  items.length === 0 ? null : (
    <Menu label={`More for ${of}`} items={items} button={<MoreHorizontal size={16} aria-hidden />} className="inline-grid place-items-center rounded-lg border border-line bg-panel px-2 py-1.5 hover:bg-page max-sm:px-3 max-sm:py-2" />
  );

export function Badge({ tone = "plain", children }: { tone?: "plain" | "good" | "warn" | "bad"; children: ReactNode }) {
  const c = { plain: "bg-page text-soft", good: "bg-brand-soft text-brand-deep", warn: "bg-warn-soft text-warn", bad: "bg-bad-soft text-bad" }[tone];
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap first-letter:uppercase ${c}`}>{children}</span>;
}

/** A white block. Without a title it starts straight with its note and buttons, under the screen's own title. */
export function Panel({ id, title, note, action, children }: { id?: string; title?: string; note?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="min-w-0 overflow-hidden rounded-xl border border-line bg-panel">
      {(title || note || action) && (
        <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            {title && <h2 className="text-base font-semibold">{title}</h2>}
            {note && <p className="max-w-[46rem] text-soft">{note}</p>}
          </div>
          {action && <div className="flex flex-wrap items-center gap-2 max-sm:has-[input]:w-full">{action}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

/** The rows that contain every typed word in one of the given columns. */
export function findIn(rows: Row[], columns: string[], text: string): Row[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? rows.filter((r) => { const all = columns.map((c) => r[c] ?? "").join(" ").toLowerCase(); return words.every((w) => all.includes(w)); }) : rows;
}
export const SearchBox = ({ label, value, set, className = "sm:w-56" }: { label: string; value: string; set: (v: string) => void; className?: string }) => (
  <label className="relative block max-sm:flex-1">
    <span className="sr-only">{label}</span>
    <Search size={16} aria-hidden className="absolute top-1/2 left-3 -translate-y-1/2 text-soft" />
    <input type="search" placeholder={label} autoComplete="off" value={value} onChange={(e) => set(e.target.value)} className={`w-full rounded-[0.625rem] border border-line bg-panel py-2 pr-3 pl-9 max-sm:text-base ${className}`} />
  </label>
);
/** A search box, and the rows it leaves. */
export function useFind(rows: Row[], columns: string[], label: string): [Row[], ReactNode] {
  const [text, setText] = useState("");
  return [findIn(rows, columns, text), <SearchBox key="find" label={label} value={text} set={setText} />];
}

export function Table({ head, empty, children }: { head: (string | { n: string })[]; empty: string; children: ReactNode[] }) {
  // On a phone each row becomes a card, and every figure needs its heading beside it.
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    for (const row of ref.current?.querySelectorAll("tbody tr") ?? []) {
      let n = 0;
      for (const cell of row.children as HTMLCollectionOf<HTMLTableCellElement>) {
        const h = head[n];
        cell.dataset.label = cell.colSpan > 1 || h === undefined ? "" : typeof h === "string" ? h : h.n;
        n += cell.colSpan;
      }
    }
  });
  if (children.length === 0) return <p className="px-4 py-10 text-center text-soft">{empty}</p>;
  return (
    <div ref={ref} className="cards overflow-x-auto">
      <table className="w-full border-collapse [&_td]:border-t [&_td]:border-line [&_td]:px-3 [&_td]:py-2.5 [&_td:first-child]:pl-4 [&_td:last-child]:pr-4 [&_th:first-child]:pl-4 [&_th:last-child]:pr-4 [&_td]:align-top [&_tbody_tr:hover]:bg-page/60 [&_tr:first-child_td]:border-t-0">
        <thead className="border-b border-line bg-page/70 text-left text-xs text-soft">
          <tr>
            {head.map((h, i) =>
              typeof h === "string" ? (
                <th key={i} className="px-3 py-2.5 font-semibold whitespace-nowrap">{h}</th>
              ) : (
                <th key={i} className="num px-3 py-2.5 font-semibold">{h.n}</th>
              ),
            )}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** A form that covers the page instead of a window over it: where it goes back to, and its icon. */
export type AsPage = { back: string; icon: LucideIcon };
export function Modal({ title, wide, page, onClose, children }: { title: string; wide?: boolean; page?: AsPage; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  if (page) {
    return (
      <dialog ref={ref} onClose={onClose} aria-label={title} className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none no-scrollbar overflow-y-auto overscroll-contain bg-page p-0 text-ink">
        <div className="mx-auto grid max-w-4xl gap-4 px-4 py-6 sm:px-6 sm:py-8">
          <button type="button" onClick={() => ref.current?.close()} className="flex items-center gap-1 justify-self-start rounded text-[0.8125rem] font-medium text-soft hover:text-ink"><ChevronLeft size={15} aria-hidden />Back to {page.back}</button>
          <h2 className="flex items-center gap-2.5 text-[1.625rem] leading-tight font-semibold"><page.icon size={25} aria-hidden className="shrink-0 text-brand" />{title}</h2>
          <div className="rounded-xl border border-line bg-panel px-5 pt-1 pb-5">{children}</div>
        </div>
      </dialog>
    );
  }
  return (
    <dialog
      ref={ref} onClose={onClose} aria-label={title}
      className={`sheet m-auto max-h-[92dvh] ${wide ? "sm:w-[min(60rem,calc(100vw-2rem))]" : "sm:w-[min(34rem,calc(100vw-2rem))]"} overflow-y-auto overscroll-contain rounded-2xl bg-panel p-0 text-ink shadow-xl max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none`}
    >
      <div className="sticky top-0 z-10 flex items-start justify-between gap-4 bg-panel px-5 pt-4 pb-2">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        <button type="button" aria-label="Close" onClick={() => ref.current?.close()} className="-mr-2 rounded-lg p-2 text-soft hover:bg-page hover:text-ink"><X size={18} /></button>
      </div>
      <div className="px-5 pb-5">{children}</div>
    </dialog>
  );
}

export type Field = {
  name: string;
  label: string;
  /** checks: tick any number of options; the value is their codes joined by commas. paste: a large box for pasted rows. note: a few lines of text. */
  /** choice: a few options side by side, one of them chosen. */
  type?: "text" | "kg" | "bags" | "date" | "select" | "choice" | "checks" | "paste" | "note";
  options?: { value: string; label: string }[];
  optional?: boolean;
  initial?: string;
  hint?: string;
  /** A date with buttons for the usual days: today, tomorrow, 3 days and a week. */
  soon?: boolean;
  /** Kept behind "Add full details" until asked for. Never a field that must be filled. */
  more?: boolean;
};
export type FormSpec = {
  title: string;
  about?: ReactNode;
  /** <module>/<action>, for example store/issue-material */
  action: string;
  button: string;
  done: string;
  /** Something to show once it is saved, made from what the API returned. done becomes its title. */
  after?: (result: unknown) => ReactNode;
  fields: Field[];
  danger?: boolean;
  wide?: boolean;
  page?: AsPage;
  /** Shows the fields marked more from the start, as when changing what is there. */
  full?: boolean;
  /** A group of fields that can be repeated, for example the lines of a receipt. */
  lines?: { name: string; fields: Field[]; /** The lines to start with, instead of one empty one. */ initial?: Values[] };
  /** Anything the plain fields cannot do. It reads and sets the same values. */
  extra?: (v: Values, set: (name: string, value: string) => void) => ReactNode;
  /** Turns the typed values into what the API expects. May throw an ApiError to explain a mistake. */
  body: (v: Values, lines: Values[]) => unknown;
  /** Sends it in its own way instead of by action, for example with a file. */
  send?: (v: Values) => Promise<unknown>;
};
export type Values = Record<string, string>;

export { inputClass };
const box = inputClass;
const blank = (fields: Field[]): Values => Object.fromEntries(fields.map((f) => [f.name, f.initial ?? (f.type === "select" || f.type === "choice" ? (f.options?.[0]?.value ?? "") : "")]));
const inDays = (n: number) => new Date(Date.now() + 5.5 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const SOON: [string, number][] = [["Today", 0], ["Tomorrow", 1], ["3 days", 3], ["1 week", 7]];

function FieldInput({ f, value, set }: { f: Field; value: string; set: (value: string) => void }) {
  const id = useId();
  const caption = (
    <span className="block text-[0.8125rem] leading-5 font-medium">
      {f.label}
      {f.optional ? <span className="font-normal text-soft"> · optional</span> : <span aria-hidden className="text-bad"> *</span>}
    </span>
  );
  const hint = f.hint && <span className="text-xs text-soft">{f.hint}</span>;
  if (f.type === "checks") {
    const on = value ? value.split(",") : [];
    return (
      <fieldset className="grid gap-1">
        <legend className="mb-1">{caption}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {f.options?.map((o) => (
            <label key={o.value} className="flex items-center gap-1.5">
              <input type="checkbox" className="accent-brand" checked={on.includes(o.value)} onChange={(e) => set((e.target.checked ? [...on, o.value] : on.filter((x) => x !== o.value)).join(","))} />
              {o.label}
            </label>
          ))}
        </div>
        {hint}
      </fieldset>
    );
  }
  if (f.type === "choice") {
    return (
      <div data-field className="grid min-w-0 content-start gap-1">
        <span id={`${id}-caption`}>{caption}</span>
        <div data-choice role="radiogroup" aria-labelledby={`${id}-caption`} className="flex flex-wrap gap-1.5">
          {f.options?.map((o) => (
            <label key={o.value} data-value={o.value} className="cursor-pointer rounded-[0.625rem] border border-line bg-panel px-3.5 py-2 text-sm font-medium text-soft hover:border-soft/50 hover:text-ink has-checked:border-brand has-checked:bg-brand has-checked:text-white has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand">
              <input type="radio" name={id} className="sr-only" checked={value === o.value} onChange={() => set(o.value)} />{o.label}
            </label>
          ))}
        </div>
        {hint}
      </div>
    );
  }
  // A dropdown and a date have buttons of their own, so their caption is a label beside them, not around them.
  if (f.type === "select" || f.type === "date") {
    return (
      <div data-field className="grid min-w-0 content-start gap-1">
        <label id={`${id}-caption`} htmlFor={id}>{caption}</label>
        {f.type === "select"
          ? <Select id={id} labelledBy={`${id}-caption`} required={!f.optional} value={value} options={f.options ?? []} onChange={set} />
          : <DateField id={id} required={!f.optional} value={value} onChange={set} />}
        {f.soon && <div className="flex flex-wrap gap-1.5 pt-0.5">{SOON.map(([label, n]) => (
          <button key={n} type="button" aria-pressed={value === inDays(n)} onClick={() => set(inDays(n))} className="rounded-full border border-line px-2.5 py-0.5 text-xs font-medium text-soft hover:text-ink aria-pressed:border-brand aria-pressed:bg-brand-soft aria-pressed:text-brand-deep max-sm:py-1.5">{label}</button>
        ))}</div>}
        {hint}
      </div>
    );
  }
  return (
    <label className="grid content-start gap-1">
      {caption}
      {f.type === "note" ? (
        <textarea className={box} rows={2} required={!f.optional} value={value} onChange={(e) => set(e.target.value)} />
      ) : f.type === "paste" ? (
        <textarea className={`${box} font-mono text-xs whitespace-pre`} rows={10} required value={value} onChange={(e) => set(e.target.value)} />
      ) : (
        <input
          className={box}
          type="text"
          inputMode={f.type === "kg" ? "decimal" : f.type === "bags" ? "numeric" : undefined}
          autoComplete="off"
          required={!f.optional}
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      )}
      {hint}
    </label>
  );
}

export function ActionForm({ spec, onClose, onDone }: { spec: FormSpec; onClose: () => void; onDone: (result: unknown) => void }) {
  const [values, setValues] = useState<Values>(() => blank(spec.fields));
  const [lines, setLines] = useState<Values[]>(() => (spec.lines ? (spec.lines.initial?.length ? spec.lines.initial.map((l) => ({ ...blank(spec.lines!.fields), ...l })) : [blank(spec.lines.fields)]) : []));
  const [error, setError] = useState<ApiError>();
  const [busy, setBusy] = useState(false);
  const [full, setFull] = useState(!!spec.full);
  // A second click lands before the button is disabled; this stops it saving twice.
  const sending = useRef(false);
  const needsOverride = error?.code === "RC003" || "overrideReason" in values;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(undefined); // the answer to this try replaces the last one
    try {
      const { result } = spec.send ? { result: await spec.send(values) } : await act(spec.action, { ...(spec.body(values, lines) as object), ...(values.overrideReason ? { overrideReason: values.overrideReason } : {}) });
      onDone(result);
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError("The server did not answer. Is it running?", "SERVER"));
      sending.current = false;
      setBusy(false);
    }
  }
  const set = (name: string, value: string) => setValues((v) => ({ ...v, [name]: value }));
  const grid = `grid grid-cols-[minmax(0,1fr)] gap-4 ${spec.page && !spec.lines ? "sm:grid-cols-2 sm:gap-x-6" : spec.lines || spec.extra ? "sm:grid-cols-3" : ""}`;
  const inputs = (list: Field[]) => list.map((f) => (
    <div key={f.name} className={`min-w-0 ${spec.page && f.type === "note" ? "sm:col-span-full" : ""}`}><FieldInput f={f} value={values[f.name] ?? ""} set={(v) => set(f.name, v)} /></div>
  ));
  const rest = spec.fields.filter((f) => f.more);

  return (
    <Modal title={spec.title} wide={spec.wide || !!spec.lines} page={spec.page} onClose={onClose}>
      {spec.about && <div className="text-soft">{spec.about}</div>}
      <form onSubmit={submit} className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className={grid}>{inputs(spec.fields.filter((f) => !f.more))}</div>
        {rest.length > 0 && <>
          <button type="button" aria-expanded={full} onClick={() => setFull(!full)} className="flex items-center gap-1.5 justify-self-start rounded font-medium text-brand hover:text-brand-deep"><ChevronDown size={16} aria-hidden className={full ? "rotate-180" : ""} />{full ? "Fewer details" : "Add full details"}</button>
          <div className={full ? grid : "hidden"}>{inputs(rest)}</div>
        </>}
        {spec.extra?.(values, set)}
        {spec.lines && lines.map((line, n) => (
          <fieldset key={n} className="rounded-lg border border-line p-3">
            <legend className="px-1 font-semibold">{spec.lines!.name} {n + 1}</legend>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-4">
              {spec.lines!.fields.map((f) => (
                <FieldInput key={f.name} f={f} value={line[f.name] ?? ""} set={(v) => setLines((all) => all.map((x, k) => (k === n ? { ...x, [f.name]: v } : x)))} />
              ))}
            </div>
            {lines.length > 1 && <div className="mt-3 text-right"><Button small onClick={() => setLines((all) => all.filter((_, k) => k !== n))}>Remove</Button></div>}
          </fieldset>
        ))}
        {spec.lines && <div><Button onClick={() => setLines((all) => [...all, blank(spec.lines!.fields)])}><Plus size={16} aria-hidden />Add another {spec.lines.name.toLowerCase()}</Button></div>}
        {error && (
          <p role="alert" className={`rounded-lg px-3 py-2 ${error.code === "RC003" ? "bg-warn-soft text-warn" : "bg-bad-soft text-bad"}`}>
            {error.code === "SIGNED_OUT" ? <>You have been signed out. <a href="/sign-in" target="_blank" rel="noreferrer" className="font-semibold underline">Sign in on a new tab</a>, then come back and save. What you typed is kept.</> : error.message}
          </p>
        )}
        {needsOverride && (
          <label className="grid gap-1">
            <span className="font-medium">Reason for using reserved material</span>
            <input className={box} required value={values.overrideReason ?? ""} onChange={(e) => set("overrideReason", e.target.value)} />
          </label>
        )}
        <div className="sticky bottom-0 -mx-5 -mb-5 flex justify-end gap-2 rounded-b-xl border-t border-line bg-panel px-5 py-3 max-sm:*:flex-1 max-sm:*:justify-center max-sm:*:py-2.5">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" tone={spec.danger ? "danger" : "main"} disabled={busy}>{busy ? "Saving…" : spec.button}</Button>
        </div>
      </form>
    </Modal>
  );
}
