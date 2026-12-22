"use client";
// Everything the signed-in person may enter, in one place, whatever screen they are on. What is listed, and for
// whom, comes from `adds` in modules/registry.ts; the database still has the last word on who may do it.
import { ArrowRight, Plus } from "lucide-react";
import Link from "next/link";
import { modules, slug, type Module } from "../modules/registry";
import type { Person } from "./lib";
import { Modal } from "./ui";

const entriesOf = (m: Module, me: Person) =>
  (m.screens ?? []).flatMap((s) => (s.adds ?? []).filter((e) => e.who(me)).map((e) => ({ ...e, icon: s.icon, href: `${m.href}/${slug(s.name)}${e.start ? `?new=${e.start}` : ""}` })));
export const mayEnter = (me: Person) => modules.some((m) => entriesOf(m, me).length > 0);

/** The dark Add button in the top bar. It opens the New entry list. */
export const NewEntryButton = ({ onClick, className = "" }: { onClick: () => void; className?: string }) =>
  <button type="button" aria-label="New entry" onClick={onClick} className={`inline-flex items-center gap-2 rounded-xl bg-rail px-4 py-2.5 font-semibold text-white hover:bg-brand-deep ${className}`}><Plus size={16} aria-hidden />Add</button>;

export function NewEntry({ me, onClose }: { me: Person; onClose: () => void }) {
  return (
    <Modal title="New entry" wide onClose={onClose}>
      <p className="mb-4 text-soft">Everything {me.position_name} can enter. Choose one to open its form.</p>
      <div className="grid gap-5">
        {modules.map((m) => ({ m, list: entriesOf(m, me) })).filter((g) => g.list.length).map(({ m, list }) => (
          <section key={m.code} aria-label={m.name}>
            <h3 className="mb-2 font-semibold">{m.name}</h3>
            <ul className="grid gap-2 sm:grid-cols-2">
              {list.map((e) => (
                <li key={e.label}>
                  <Link href={e.href} onClick={onClose} className="flex h-full items-center gap-3 rounded-xl border border-line px-3 py-2.5 hover:border-brand hover:bg-brand-soft">
                    <e.icon size={19} aria-hidden className="shrink-0 text-brand" />
                    <span className="min-w-0 flex-1"><span className="block font-medium">{e.label}</span><span className="block text-xs text-soft">{e.about}</span></span>
                    <ArrowRight size={16} aria-hidden className="shrink-0 text-soft" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Modal>
  );
}
