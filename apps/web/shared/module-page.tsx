"use client";
import { Check, ChevronRight, House, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { modules, slug, type Module, type NavScreen } from "../modules/registry";
import { act, getList, type Row } from "./lib";
import { useMe } from "./shell";
import { ActionForm, Button, Modal, type FormSpec } from "./ui";

export type Data = Record<string, Row[]>;
export type ScreenProps = {
  /** The screen's lists, by the part of their address after the slash: store/stock is data.stock */
  data: Data;
  open: (spec: FormSpec) => void;
  /** Saves at once, without a form: for a single tap such as Start. */
  run: (action: string, body: unknown, done: string) => void;
  /** Opens another screen, optionally on one record. It is looked for in this module first, then in the others. */
  go: (screen: string, record?: string) => void;
  record?: string;
};
/** name matches a screen of the module in modules/registry.ts. lists are the <module>/<list> addresses it needs. */
export type Screen = { name: string; Component: ComponentType<ScreenProps>; lists: string[] };

const keyOf = (address: string) => address.split("/")[1]!;
// What was loaded last, so that going back to a screen shows it at once while it is refreshed.
// Signing out reloads the page, which empties it.
const seen: Data = {};

/** Loads lists into data, and loads them again on demand. */
export function useLists(addresses: string[]) {
  const [data, setData] = useState<Data>(() => ({ ...seen }));
  const [failed, setFailed] = useState<string>();
  const wanted = addresses.join(",");
  const load = useCallback(async () => {
    const list = wanted ? wanted.split(",") : [];
    try {
      const rows = await Promise.all(list.map((a) => getList(a)));
      list.forEach((a, i) => (seen[keyOf(a)] = rows[i]!));
      setData({ ...seen });
      setFailed(undefined);
    } catch (e) {
      setFailed((e as Error).message);
    }
  }, [wanted]);
  useEffect(() => void load(), [load]);
  return { data, failed, load, ready: addresses.every((a) => data[keyOf(a)]) };
}

/**
 * Opens a form straight away when the New entry menu asked for it: ?new=receive opens forms.receive. The
 * names are the `start` of each entry in modules/registry.ts. Give false for a form this person may not use.
 */
export function useStart(forms: Record<string, (() => void) | false>) {
  const asked = useSearchParams().get("new");
  const path = usePathname();
  const router = useRouter();
  const latest = useRef(forms);
  useEffect(() => void (latest.current = forms));
  useEffect(() => {
    if (!asked) return;
    const form = latest.current[asked];
    if (form) form();
    router.replace(path);   // so that a refresh, or coming back, does not open it again
  }, [asked, path, router]);
}

// Where a screen's own buttons go: at the right of its title.
const HeadSlot = createContext<HTMLElement | null>(null);
/** Puts a screen's main buttons beside its title. */
export function Actions({ children }: { children: ReactNode }) {
  const at = useContext(HeadSlot);
  return at && createPortal(children, at);
}

/** Where you are, above the title with its icon, and the screen's buttons at the right: the layout of Aina CRM. */
export function PageHead({ title, about, trail = [], icon: Icon, slot }: { title: string; about?: string; trail?: string[]; icon?: LucideIcon; slot?: (e: HTMLElement | null) => void }) {
  return (
    <header className="pb-1 print:hidden">
      {trail.length > 0 && (
        <nav aria-label="You are here" className="mb-2.5 flex items-center gap-1.5 text-[0.8125rem] text-soft max-sm:hidden">
          <Link href="/" className="flex items-center gap-1.5 hover:text-ink"><House size={14} aria-hidden />Home</Link>
          {trail.map((t, i) => <span key={t} className="flex items-center gap-1.5"><ChevronRight size={13} aria-hidden /><span className={i === trail.length - 1 ? "font-semibold text-ink" : ""}>{t}</span></span>)}
        </nav>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2.5 text-[1.75rem] leading-tight font-semibold tracking-[-0.022em]">{Icon && <Icon size={26} strokeWidth={1.9} aria-hidden className="shrink-0 text-brand" />}{title}</h1>
          {about && <p className="mt-1 max-w-[46rem] text-sm text-soft">{about}</p>}
        </div>
        <div ref={slot} className="flex flex-wrap items-center gap-2 empty:hidden" />
      </div>
    </header>
  );
}

export function LoadState({ ready, failed, retry }: { ready: boolean; failed?: string; retry: () => void }) {
  if (failed) {
    return (
      <div role="alert" className="flex items-center justify-between gap-3 rounded-lg bg-bad-soft px-4 py-3 text-bad">
        <span>{failed}</span>
        <Button small onClick={retry}>Try again</Button>
      </div>
    );
  }
  if (ready) return null;
  return (
    <div role="status" aria-label="Loading" className="grid animate-pulse gap-3 rounded-xl border border-line bg-panel p-4 motion-reduce:animate-none">
      {["w-1/3", "w-full", "w-11/12", "w-full", "w-4/5"].map((w, i) => <span key={i} className={`h-4 rounded bg-line/70 ${w}`} />)}
    </div>
  );
}

/** The page every module is made of: one screen at a time, its lists, and forms that save and reload. */
export function ModulePage({ code, screens }: { code: string; screens: Screen[] }) {
  const { me } = useMe();
  const at = usePathname().split("/")[2];
  const mod = modules.find((m) => m.code === code)!;
  const about = mod.screens!.find((s) => slug(s.name) === at) ?? mod.screens!.find((s) => !s.who || s.who(me)) ?? mod.screens![0]!;
  if ((mod.who && !mod.who(me)) || (about.who && !about.who(me))) {
    return <><PageHead title={about.name} trail={[mod.name]} icon={about.icon} /><p className="rounded-xl border border-line bg-panel px-4 py-10 text-center text-soft">This page is not for your position, {me.position_name}.</p></>;
  }
  return <ModuleScreen mod={mod} screen={screens.find((s) => s.name === about.name)!} about={about} />;
}

function ModuleScreen({ mod, screen, about }: { mod: Module; screen: Screen; about: NavScreen }) {
  const { reload } = useMe();
  const router = useRouter();
  const record = useSearchParams().get("record") ?? undefined;
  const { data, failed, load, ready } = useLists(screen.lists);
  const [spec, setSpec] = useState<FormSpec>();
  const [done, setDone] = useState<string>();
  const [after, setAfter] = useState<{ title: string; body: ReactNode }>();

  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(undefined), 5000);
    return () => clearTimeout(t);
  }, [done]);
  const go = useCallback(
    (name: string, rec?: string) => {
      const has = (m: Module) => m.screens?.some((s) => s.name === name);
      const to = has(mod) ? mod : (modules.find(has) ?? mod);
      router.push(`${to.href}/${slug(name)}${rec ? `?record=${encodeURIComponent(rec)}` : ""}`);
    },
    [router, mod],
  );
  const running = useRef(false);
  const [refused, setRefused] = useState<string>();
  const run = useCallback(async (action: string, body: unknown, message: string) => {
    if (running.current) return;   // a second tap before the first is saved
    running.current = true;
    setRefused(undefined);
    try {
      await act(action, body);
      setDone(message);
      await load();
      reload();
    } catch (e) { setRefused((e as Error).message); }
    running.current = false;
  }, [load, reload]);
  const { Component } = screen;
  const [slot, setSlot] = useState<HTMLElement | null>(null);

  return (
    <HeadSlot value={slot}>
      <PageHead title={screen.name} trail={screen.name === mod.name ? [mod.name] : [mod.name, screen.name]} about={about.about} icon={about.icon} slot={setSlot} />
      <LoadState ready={ready} failed={failed} retry={load} />
      {refused && <p role="alert" className="rounded-lg bg-bad-soft px-4 py-3 text-bad">{refused}</p>}
      {ready && <Component key={`${screen.name}|${record ?? ""}`} data={data} open={setSpec} run={run} go={go} record={record} />}

      {spec && (
        <ActionForm
          key={`${spec.action}|${spec.title}`} spec={spec} onClose={() => setSpec(undefined)}
          onDone={(result) => {
            setSpec(undefined);
            if (spec.after) setAfter({ title: spec.done, body: spec.after(result) });
            else setDone(spec.done);
            void load();
            reload();
          }}
        />
      )}
      {after && (
        <Modal title={after.title} onClose={() => setAfter(undefined)}>
          {after.body}
          <div className="mt-5 flex justify-end"><Button tone="main" onClick={() => setAfter(undefined)}>Done</Button></div>
        </Modal>
      )}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-5 z-30 flex justify-center px-4">
        {done && <p className="flex items-center gap-2 rounded-lg bg-rail px-4 py-3 font-medium text-white shadow-lg"><Check size={18} className="text-sun" aria-hidden />{done}</p>}
      </div>
    </HeadSlot>
  );
}
