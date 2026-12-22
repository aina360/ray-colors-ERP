"use client";
// The bell in the top bar. These are SAMPLE notifications, to show how it will look; nothing here is read from the
// database yet. Reading and marking them only changes this page, and a reload brings them back.
import { Bell, CheckCheck, CircleAlert, ClipboardCheck, FlaskConical, Truck, type LucideIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

type Sample = { id: number; icon: LucideIcon; tone: string; text: string; about: string; when: string };
const samples: Sample[] = [
  { id: 1, icon: FlaskConical, tone: "bg-brand-soft text-brand", text: "QC cleared lot P00005", about: "Titanium Dioxide, 600 kg moved from Quarantine to RM.", when: "10 min ago" },
  { id: 2, icon: Truck, tone: "bg-warn-soft text-warn", text: "DSP-00003 is ready to load", about: "150 kg White Masterbatch W-70 at Unit 3.", when: "25 min ago" },
  { id: 3, icon: CircleAlert, tone: "bg-bad-soft text-bad", text: "Transfer CH-00004 arrived 2 kg short", about: "One bag was torn on the way to Unit 2.", when: "1 hour ago" },
  { id: 4, icon: ClipboardCheck, tone: "bg-brand-soft text-brand", text: "Audit round needs a count", about: "10 items were picked for the Technical Head.", when: "3 hours ago" },
  { id: 5, icon: CircleAlert, tone: "bg-warn-soft text-warn", text: "Carbon Black is below its minimum level", about: "Free stock is under 2,000 kg.", when: "Yesterday" },
];

export function Notifications() {
  const id = useId();
  const at = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [read, setRead] = useState<Set<number>>(new Set());
  const unread = samples.filter((n) => !read.has(n.id)).length;
  const place = () => {
    const b = at.current!.getBoundingClientRect(), l = list.current!;
    l.style.top = `${b.bottom + 8}px`;
    l.style.left = `${Math.max(8, Math.min(b.right - l.offsetWidth + 24, window.innerWidth - l.offsetWidth - 8))}px`;
  };
  return (
    <>
      <button ref={at} type="button" aria-label={unread ? `Notifications, ${unread} new` : "Notifications"} popoverTarget={id} className="relative grid size-10 place-items-center rounded-full bg-page text-soft hover:text-ink">
        <Bell size={19} aria-hidden />
        {unread > 0 && <span aria-hidden className="absolute -top-1 -right-1 min-w-5 rounded-full bg-ray-3 px-1 text-center text-[0.6875rem] leading-5 font-semibold text-white">{unread}</span>}
      </button>
      <div ref={list} id={id} popover="auto" onToggle={(e) => e.newState === "open" && place()} className="m-0 w-[min(24rem,calc(100vw-1rem))] rounded-xl border border-line bg-panel p-0 text-sm text-ink shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <p className="text-base font-semibold">Notifications{unread > 0 && <span className="ml-2 rounded-full bg-brand-soft px-2 py-0.5 text-xs font-medium text-brand-deep">{unread} new</span>}</p>
          <button type="button" disabled={!unread} onClick={() => setRead(new Set(samples.map((n) => n.id)))} className="flex items-center gap-1 font-medium text-brand hover:underline disabled:pointer-events-none disabled:text-soft"><CheckCheck size={15} aria-hidden />Mark all read</button>
        </div>
        <ul className="max-h-[22rem] divide-y divide-dashed divide-line overflow-y-auto">
          {samples.map((n) => (
            <li key={n.id}>
              <button type="button" onClick={() => setRead((r) => new Set(r).add(n.id))} className={`flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-page ${read.has(n.id) ? "" : "bg-brand-soft/40"}`}>
                <span aria-hidden className={`grid size-9 shrink-0 place-items-center rounded-full ${n.tone}`}><n.icon size={17} /></span>
                <span className="min-w-0 flex-1"><span className={`block ${read.has(n.id) ? "font-medium" : "font-semibold"}`}>{n.text}</span><span className="block text-soft">{n.about}</span><span className="mt-0.5 block text-xs text-soft">{n.when}</span></span>
                {!read.has(n.id) && <span aria-hidden className="mt-2 size-2 shrink-0 rounded-full bg-ray-3" />}
              </button>
            </li>
          ))}
        </ul>
        <p className="border-t border-line px-4 py-2.5 text-xs text-soft">These are sample notifications, to show how the bell will look.</p>
      </div>
    </>
  );
}
