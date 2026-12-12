"use client";
import { Check } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { modules, slug } from "../modules/registry";
import { getList, type Row } from "./lib";
import { useMe } from "./shell";
import { ActionForm, Button, Modal, type FormSpec } from "./ui";

export type Data = Record<string, Row[]>;
export type ScreenProps = {
  /** The screen's lists, by the part of their address after the slash: store/stock is data.stock */
  data: Data;
  open: (spec: FormSpec) => void;
  /** Opens another screen of this module, optionally on one record. */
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

export function PageHead({ title, about }: { title: string; about?: string }) {
  return (
    <header className="pb-1 print:hidden">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {about && <p className="mt-0.5 max-w-[46rem] text-soft">{about}</p>}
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
  const { reload } = useMe();
  const router = useRouter();
  const at = usePathname().split("/")[2];
  const record = useSearchParams().get("record") ?? undefined;
  const mod = modules.find((m) => m.code === code)!;
  const screen = screens.find((s) => slug(s.name) === at) ?? screens[0]!;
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
    (name: string, rec?: string) => router.push(`${mod.href}/${slug(name)}${rec ? `?record=${encodeURIComponent(rec)}` : ""}`),
    [router, mod],
  );
  const { Component } = screen;

  return (
    <>
      <PageHead title={screen.name} about={mod.screens!.find((s) => s.name === screen.name)?.about} />
      <LoadState ready={ready} failed={failed} retry={load} />
      {ready && <Component key={`${screen.name}|${record ?? ""}`} data={data} open={setSpec} go={go} record={record} />}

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
    </>
  );
}
