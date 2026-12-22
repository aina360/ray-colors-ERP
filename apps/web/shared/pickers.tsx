"use client";
// The app's own dropdown and date field, in place of the browser's, which look different on every machine.
// Their lists are popovers: they lie above everything, inside a form's window too, and Esc closes them.
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject, type ToggleEvent } from "react";
import { flushSync } from "react-dom";

export type Option = { value: string; label: string };

// 16px on a phone: below that, iPhones zoom the page when a field is touched.
export const inputClass = "w-full rounded-lg border border-edge bg-panel px-3 py-2 text-base focus-visible:outline-offset-0 sm:text-sm";
const sheet = "m-0 flex-col rounded-xl border border-line bg-panel p-1.5 text-sm text-ink shadow-[0_12px_32px_rgb(35_20_54/0.18)] [&:popover-open]:flex";

/** A popover that stays beside its field: under it, or above when there is more room there. */
function usePopup(anchor: RefObject<HTMLElement | null>, asWide: boolean) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const place = () => {
    const a = anchor.current, p = box.current;
    if (!a || !p) return;
    const r = a.getBoundingClientRect();
    p.style.inset = "auto";
    if (asWide) p.style.minWidth = `${r.width}px`; // a list is at least as wide as its field
    p.style.maxHeight = "none";
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
    const down = p.offsetHeight <= below || below >= above;
    p.style.maxHeight = `${Math.min(down ? below : above, 380)}px`;
    p.style.top = `${down ? r.bottom + 4 : r.top - 4 - p.offsetHeight}px`;
    p.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - p.offsetWidth - 8))}px`;
  };
  useEffect(() => {
    if (!open) return;
    place();
    // The page, or the form's window, may scroll while the list is open. Scrolling the list itself moves nothing.
    const moved = (e: Event) => e.target !== box.current && !box.current?.contains(e.target as Node) && place();
    window.addEventListener("scroll", moved, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", moved, true);
      window.removeEventListener("resize", place);
    };
  });
  return {
    id, box, open, place,
    // What is inside is made just before the list shows, so it can be measured and focused at once.
    onBeforeToggle: (e: ToggleEvent<HTMLDivElement>) => flushSync(() => setOpen(e.newState === "open")),
    show: () => box.current?.showPopover(),
    close: () => {
      box.current?.hidePopover();
      anchor.current?.focus();
    },
  };
}

/**
 * A dropdown. A long list can be searched. label names it where no caption beside it does; with a caption,
 * pass the caption's id as labelledBy.
 */
export function Select({ id, value, options, onChange, label, labelledBy, required, className = inputClass }: {
  id?: string; value: string; options: Option[]; onChange: (value: string) => void; label?: string; labelledBy?: string; required?: boolean; className?: string;
}) {
  const at = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const own = useId();
  const button = id ?? own;
  const pop = usePopup(at, true);
  const [active, setActive] = useState(0);
  const [words, setWords] = useState("");
  const typed = useRef({ text: "", at: 0 });
  const selected = options.find((o) => String(o.value) === String(value));
  const searchable = options.length > 8;
  const shown = words ? options.filter((o) => words.toLowerCase().split(/\s+/).every((w) => o.label.toLowerCase().includes(w))) : options;

  const pick = (o?: Option) => {
    if (!o) return;
    onChange(String(o.value));
    pop.close();
  };
  const light = (n: number) => {
    const next = Math.max(0, Math.min(n, shown.length - 1));
    setActive(next);
    list.current?.children[next]?.scrollIntoView({ block: "nearest" });
  };
  function opened(e: ToggleEvent<HTMLDivElement>) {
    if (e.newState !== "open") return;
    pop.place();
    const box = pop.box.current!;
    (box.querySelector("input") ?? list.current)?.focus({ preventScroll: true });
    box.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }
  function keys(e: KeyboardEvent) {
    const step = { ArrowDown: active + 1, ArrowUp: active - 1, PageDown: active + 8, PageUp: active - 8, Home: 0, End: shown.length - 1 }[e.key];
    if (step !== undefined) {
      e.preventDefault();
      light(step);
    } else if (e.key === "Enter" || (e.key === " " && !searchable)) {
      e.preventDefault(); // Enter must not save the form behind the list
      pick(shown[active]);
    } else if (e.key === "Tab") {
      pop.close();
    } else if (!searchable && e.key.length === 1) {
      // Typing the first letters goes to the choice, as the browser's own list does.
      const now = Date.now();
      typed.current = { text: (now - typed.current.at > 700 ? "" : typed.current.text) + e.key.toLowerCase(), at: now };
      const n = options.findIndex((o) => o.label.toLowerCase().startsWith(typed.current.text));
      if (n >= 0) light(n);
    }
  }
  const optionId = (n: number) => `${pop.id}-${n}`;

  return (
    <div className="relative min-w-0">
      <button
        ref={at} type="button" id={button} popoverTarget={pop.id}
        aria-haspopup="listbox" aria-expanded={pop.open}
        aria-label={label ? `${label}: ${selected?.label ?? "nothing chosen"}` : undefined}
        aria-labelledby={labelledBy ? `${labelledBy} ${button}` : undefined}
        data-select data-choices={options.filter((o) => o.value !== "").length}
        onClick={() => { setWords(""); setActive(Math.max(0, options.indexOf(selected!))); }}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          at.current!.click();
        }}
        className={`${className} flex items-center justify-between gap-2 text-left ${pop.open ? "border-brand" : "hover:border-soft"}`}
      >
        <span className={`truncate ${selected ? "" : "text-soft"}`}>{selected?.label ?? "Choose…"}</span>
        <ChevronDown size={16} aria-hidden className={`shrink-0 text-soft transition-transform ${pop.open ? "rotate-180" : ""}`} />
      </button>
      {/* Takes part in the form's own check, so a form is not saved with nothing chosen. */}
      {required && <input tabIndex={-1} aria-hidden required value={value} onChange={() => {}} onFocus={() => at.current?.focus()} className="pointer-events-none absolute bottom-0 left-1/2 h-px w-px opacity-0" />}
      <div ref={pop.box} id={pop.id} popover="auto" onBeforeToggle={pop.onBeforeToggle} onToggle={opened} onKeyDown={keys} className={`${sheet} max-w-[calc(100vw-1rem)]`}>
        {pop.open && (
          <>
            {searchable && (
              <div className="relative mb-1.5 shrink-0">
                <Search size={15} aria-hidden className="absolute top-1/2 left-3 -translate-y-1/2 text-soft" />
                <input
                  type="text" role="combobox" aria-expanded aria-controls={`${pop.id}-list`} aria-activedescendant={optionId(active)} aria-label="Search the list"
                  autoComplete="off" placeholder="Type to search" value={words} onChange={(e) => { setWords(e.target.value); setActive(0); }}
                  className="w-full rounded-lg border border-line bg-page/60 py-2 pr-3 pl-9 text-base sm:text-sm"
                />
              </div>
            )}
            <div ref={list} id={`${pop.id}-list`} role="listbox" tabIndex={-1} aria-activedescendant={optionId(active)} className="min-h-0 overflow-y-auto overscroll-contain outline-none">
              {shown.map((o, n) => (
                <button
                  key={o.value} id={optionId(n)} type="button" tabIndex={-1} role="option" data-value={o.value} aria-selected={o === selected}
                  onClick={() => pick(o)} onMouseMove={() => setActive(n)}
                  className={`flex w-full items-center justify-between gap-4 rounded-lg px-3 py-2 text-left max-sm:py-3 ${n === active ? "bg-brand-soft" : ""} ${o === selected ? "font-semibold text-brand-deep" : ""}`}
                >
                  <span>{o.label}</span>
                  {o === selected && <Check size={15} aria-hidden className="shrink-0 text-brand" />}
                </button>
              ))}
              {shown.length === 0 && <p className="px-3 py-3 text-soft">Nothing matches.</p>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");
/** yyyy-mm-dd of a day given as a UTC date, which is what all the arithmetic here uses. */
const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
const todayIso = () => { const n = new Date(); return `${n.getFullYear()}-${pad(n.getMonth() + 1)}-${pad(n.getDate())}`; };
const shownDay = (value: string) => (value ? `${Number(value.slice(8))} ${MONTHS[Number(value.slice(5, 7)) - 1]} ${value.slice(0, 4)}` : "");

/** What someone typed, as yyyy-mm-dd: 22-12-2026, 22/12/26, 22 Dec, 2026-12-22. null if it is not a day. */
function readDay(text: string): string | null {
  const t = text.trim().toLowerCase();
  let y: number, m: number, d: number;
  let p;
  if ((p = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t))) [y, m, d] = [Number(p[1]), Number(p[2]), Number(p[3])];
  else if ((p = /^(\d{1,2})\s*[-/. ]\s*(\d{1,2}|[a-z]{3,9})(?:\s*[-/., ]\s*(\d{2}|\d{4}))?$/.exec(t))) {
    d = Number(p[1]);
    m = /^\d/.test(p[2]!) ? Number(p[2]) : MONTHS.findIndex((x) => p![2]!.startsWith(x.toLowerCase())) + 1;
    y = p[3] ? Number(p[3].length === 2 ? `20${p[3]}` : p[3]) : new Date().getFullYear();
  } else return null;
  const day = utc(y, m - 1, d);
  return y > 1900 && day.getUTCMonth() === m - 1 && day.getUTCDate() === d ? iso(day) : null;
}

/** A date: type it, or choose it from the calendar. The value is yyyy-mm-dd. */
export function DateField({ id, value, onChange, required, className = inputClass }: { id?: string; value: string; onChange: (value: string) => void; required?: boolean; className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const pop = usePopup(wrap, false);
  const [typed, setTyped] = useState<string | null>(null);
  const [day, setDay] = useState(value || todayIso());
  const [choosingMonth, setChoosingMonth] = useState(false);
  const wrong = typed !== null && typed.trim() !== "" && !readDay(typed);
  useEffect(() => {
    input.current?.setCustomValidity(wrong ? "Type the date as 22-12-2026" : "");
  }, [wrong]);

  const at = new Date(`${day}T00:00:00Z`);
  const year = at.getUTCFullYear(), month = at.getUTCMonth();
  const first = utc(year, month, 1);
  const cells = Array.from({ length: 42 }, (_, n) => utc(year, month, 1 - ((first.getUTCDay() + 6) % 7) + n));
  /** The same day of another month, or that month's last day. */
  const inMonth = (y: number, m: number) => iso(utc(y, m, Math.min(at.getUTCDate(), utc(y, m + 1, 0).getUTCDate())));

  const choose = (v: string) => {
    setTyped(null);
    onChange(v);
    pop.box.current?.hidePopover();
    input.current?.focus();
  };
  const focusDay = () => pop.box.current?.querySelector<HTMLElement>("[data-day][tabindex='0']")?.focus({ preventScroll: true });
  function opened(e: ToggleEvent<HTMLDivElement>) {
    if (e.newState !== "open") return;
    pop.place();
    focusDay();
  }
  function keys(e: KeyboardEvent) {
    if (choosingMonth || !(e.target as HTMLElement).dataset.day) return;
    const days = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    const next = days !== undefined ? iso(utc(year, month, at.getUTCDate() + days))
      : e.key === "PageUp" ? inMonth(year, month - 1) : e.key === "PageDown" ? inMonth(year, month + 1) : undefined;
    if (!next) return;
    e.preventDefault();
    flushSync(() => setDay(next));
    focusDay();
  }
  const arrow = (label: string, icon: ReactNode, to: string) => (
    <button type="button" aria-label={label} onClick={() => setDay(to)} className="grid size-8 place-items-center rounded-lg text-soft hover:bg-page hover:text-ink">{icon}</button>
  );
  const foot = "rounded-lg px-3 py-1.5 font-medium text-brand hover:bg-brand-soft";

  return (
    <div ref={wrap} className="relative min-w-0">
      <input
        ref={input} id={id} type="text" autoComplete="off" placeholder="dd-mm-yyyy" required={required} className={`${className} pr-11`}
        value={typed ?? shownDay(value)}
        onChange={(e) => { setTyped(e.target.value); onChange(readDay(e.target.value) ?? ""); }}
        onBlur={() => { if (!wrong) setTyped(null); }}
      />
      <button type="button" aria-label="Open the calendar" aria-expanded={pop.open} popoverTarget={pop.id}
        onClick={() => { setDay(value || todayIso()); setChoosingMonth(false); }}
        className="absolute top-1/2 right-1 grid size-8 -translate-y-1/2 place-items-center rounded-md text-soft hover:bg-page hover:text-brand">
        <CalendarDays size={16} aria-hidden />
      </button>
      <div ref={pop.box} id={pop.id} popover="auto" role="dialog" aria-label="Calendar" onBeforeToggle={pop.onBeforeToggle} onToggle={opened} onKeyDown={keys} className={`${sheet} overflow-y-auto p-3`}>
        {pop.open && (
          <div className="w-64">
            <div className="flex items-center justify-between">
              {choosingMonth ? arrow("Year before", <ChevronLeft size={18} />, inMonth(year - 1, month)) : arrow("Month before", <ChevronLeft size={18} />, inMonth(year, month - 1))}
              <button type="button" onClick={() => setChoosingMonth((c) => !c)} aria-label="Choose the month and year" className="rounded-lg px-3 py-1.5 font-semibold hover:bg-page">
                {choosingMonth ? year : `${MONTHS[month]} ${year}`}
              </button>
              {choosingMonth ? arrow("Year after", <ChevronRight size={18} />, inMonth(year + 1, month)) : arrow("Month after", <ChevronRight size={18} />, inMonth(year, month + 1))}
            </div>
            {choosingMonth ? (
              <div className="mt-2 grid grid-cols-3 gap-1">
                {MONTHS.map((name, m) => (
                  <button key={name} type="button" onClick={() => { setDay(inMonth(year, m)); setChoosingMonth(false); }}
                    className={`rounded-lg py-3 font-medium ${m === month ? "bg-brand text-white" : "hover:bg-brand-soft"}`}>{name}</button>
                ))}
              </div>
            ) : (
              <div className="mt-2 grid grid-cols-7 text-center tabular-nums">
                {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((w) => <span key={w} className="py-1 text-xs font-semibold text-soft">{w}</span>)}
                {cells.map((c) => {
                  const v = iso(c);
                  const on = v === value;
                  return (
                    <button key={v} type="button" data-day={v} tabIndex={v === day ? 0 : -1} aria-label={shownDay(v)} aria-pressed={on} onClick={() => choose(v)}
                      className={`mx-auto grid size-9 place-items-center rounded-lg ${on ? "bg-brand font-semibold text-white" : `hover:bg-brand-soft ${c.getUTCMonth() === month ? "" : "text-soft/50"}`} ${v === todayIso() && !on ? "font-semibold text-brand ring-1 ring-brand/50 ring-inset" : ""}`}>
                      {c.getUTCDate()}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="mt-2 flex justify-between border-t border-line pt-2">
              {required ? <span /> : <button type="button" className={foot} onClick={() => choose("")}>Clear</button>}
              <button type="button" className={foot} onClick={() => choose(todayIso())}>Today</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
