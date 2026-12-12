"use client";
import { ChevronsUpDown, House, KeyRound, LogOut, Menu as MenuIcon, ScanSearch, Search, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { modules, slug } from "../modules/registry";
import { act, getList, signedOut, type Person, type Row } from "./lib";
import { Logo, Mark } from "./mark";
import { ChangePassword } from "./sign-in";
import { Menu, Modal } from "./ui";

const Me = createContext<{ me: Person; reload: () => void } | null>(null);
/** The signed-in person, and reload() to refresh the counts in the menu after a change. */
export const useMe = () => useContext(Me)!;

const built = modules.filter((m) => m.href);
const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();

async function signOut() {
  await act("auth/sign-out", {}).catch(() => {});
  window.location.assign("/sign-in");
}

const account = (onPassword: () => void) => [
  { label: "Change password", icon: KeyRound, onClick: onPassword },
  { label: "Sign out", icon: LogOut, onClick: signOut },
];

/** The frame around every module: the side menu, who you are, and the counts of what waits. */
export function Shell({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Person>();
  const [counts, setCounts] = useState<Record<string, Row>>({});
  const [down, setDown] = useState(false);
  const [changing, setChanging] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const path = usePathname();

  const reload = useCallback(() => {
    for (const m of built) if (m.waiting) getList(m.waiting).then(([row]) => setCounts((c) => ({ ...c, [m.code]: row! })), () => {});
  }, []);

  // Asked again whenever this tab comes back into view: someone else may have signed in on this
  // computer in another tab, and entries must never be made under the wrong name.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let who: string | undefined;
    const check = () => {
      clearTimeout(timer);
      getList<Person>("auth/me").then(
        (p) => {
          setDown(false);
          if (who && who !== p.id) return window.location.reload();
          who = p.id;
          setMe(p);
        },
        (e) => {
          if (signedOut(e)) return;
          setDown(true);
          timer = setTimeout(check, 3000);
        },
      );
    };
    const seen = () => document.visibilityState === "visible" && check();
    check();
    document.addEventListener("visibilitychange", seen);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", seen);
    };
  }, []);
  const ready = me && !me.must_change_password;
  useEffect(() => {
    drawer.current?.close();
    page.current?.scrollTo({ top: 0 });
    if (ready) reload();
  }, [path, ready, reload]);

  if (!me) return <p role="status" className="grid min-h-dvh place-items-center text-soft">{down ? "The server is not answering. Trying again…" : "Loading…"}</p>;
  if (!ready) {
    return (
      <main className="ray grid min-h-dvh place-items-center p-4">
        <div className="w-full max-w-md rounded-2xl bg-panel p-6 sm:p-8">
          <Logo className="mb-5 h-16" />
          <h1 className="text-xl font-semibold">Choose your own password</h1>
          <p className="mt-1 mb-5 text-soft">You signed in with a temporary one. From now on, everything entered with your password is in your name.</p>
          <ChangePassword first onDone={() => window.location.reload()} />
          <button type="button" className="mt-4 font-medium text-soft underline underline-offset-2 hover:text-ink" onClick={signOut}>Sign out</button>
        </div>
      </main>
    );
  }

  const nav = (close: () => void) => <Nav me={me} counts={counts} path={path} onPassword={() => { close(); setChanging(true); }} />;
  return (
    <Me value={{ me, reload }}>
      <div className="lg:grid lg:h-dvh lg:grid-cols-[16rem_minmax(0,1fr)] lg:overflow-hidden print:block print:h-auto print:overflow-visible">
        <aside className="hidden h-dvh overflow-hidden border-r border-line bg-panel lg:block print:hidden">{nav(() => {})}</aside>
        <div className="sticky top-0 z-20 flex items-center gap-2 border-b border-line bg-panel px-2 py-1.5 lg:hidden print:hidden">
          <button type="button" aria-label="Open the menu" className="rounded-lg p-2.5 hover:bg-page" onClick={() => drawer.current?.showModal()}><MenuIcon size={22} /></button>
          <Link href="/" aria-label="Home" className="flex items-center gap-2 font-semibold"><Mark className="h-7" /><span className="text-soft">ERP</span></Link>
          <span className="ml-auto"><Menu label={`${me.name}: your account`} items={account(() => setChanging(true))} className="grid size-11 place-items-center rounded-full" button={<span className="grid size-8 place-items-center rounded-full bg-sun text-xs font-semibold text-rail">{initials(me.name)}</span>} /></span>
        </div>
        <dialog
          ref={drawer} aria-label="Menu" onClick={(e) => e.target === e.currentTarget && drawer.current?.close()}
          className="m-0 h-dvh max-h-none w-[min(19rem,88vw)] max-w-none bg-panel p-0 text-ink"
        >
          <button type="button" aria-label="Close the menu" className="absolute top-4 right-3 rounded-lg p-2 hover:bg-page" onClick={() => drawer.current?.close()}><X size={20} /></button>
          {nav(() => drawer.current?.close())}
        </dialog>
        <div ref={page} className="no-scrollbar lg:h-dvh lg:overflow-y-auto lg:overscroll-contain print:h-auto print:overflow-visible">
          <main className="mx-auto grid w-full max-w-[92rem] grid-cols-[minmax(0,1fr)] content-start gap-4 px-4 py-5 sm:px-6 lg:px-8 lg:py-7 print:max-w-none print:p-0">{children}</main>
        </div>
      </div>
      {changing && (
        <Modal title="Change your password" onClose={() => setChanging(false)}>
          <p className="mb-4 text-soft">Every other phone or computer you are signed in on will be signed out.</p>
          <ChangePassword onDone={() => setChanging(false)} />
        </Modal>
      )}
    </Me>
  );
}

type Hit = { name: string; where: string; href: string; icon: LucideIcon };
const screens: Hit[] = [
  { name: "Home", where: "", href: "/", icon: House },
  ...built.flatMap((m) => m.screens!.map((sc) => ({ name: sc.name, where: [m.name, sc.group].filter(Boolean).join(" · "), href: `${m.href}/${slug(sc.name)}`, icon: sc.icon }))),
];
const words = (t: string) => t.toLowerCase().split(/\s+/).filter(Boolean);

function Nav({ me, counts, path, onPassword }: { me: Person; counts: Record<string, Row>; path: string; onPassword: () => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const current = built.find((m) => path.startsWith(m.href!));
  const asked = words(q);
  const hits = asked.length ? screens.filter((h) => asked.every((w) => `${h.name} ${h.where}`.toLowerCase().includes(w))).slice(0, 8) : [];
  const go = (href: string) => { setQ(""); router.push(href); };
  const trace = `/store/trace?record=${encodeURIComponent(q.trim())}`;
  const find = (e: FormEvent) => {
    e.preventDefault();
    if (q.trim()) go(hits[0]?.href ?? trace);
  };
  const item = (here: boolean) =>
    `flex items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium lg:py-[0.3rem] ${here ? "bg-brand-soft text-brand-deep" : "text-soft hover:bg-page hover:text-ink"}`;
  return (
    <div className="flex h-full flex-col">
      <div aria-hidden className="ray h-1 shrink-0" />
      <Link href="/" aria-label="Home" className="px-5 pt-4 pb-3"><Logo className="h-[4.25rem]" /></Link>
      <form onSubmit={find} role="search" className="relative mx-3 mb-2">
        <Search size={16} aria-hidden className="absolute top-1/2 left-3 -translate-y-1/2 text-soft" />
        <input
          aria-label="Find a screen, or trace a lot or batch" placeholder="Find a screen or lot" autoComplete="off" value={q}
          onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setQ("")}
          className="w-full rounded-lg border border-line bg-page py-2 pr-8 pl-9 placeholder:text-soft max-sm:text-base"
        />
        {q && <button type="button" aria-label="Clear the search" onClick={() => setQ("")} className="absolute top-1/2 right-1.5 grid size-7 -translate-y-1/2 place-items-center rounded text-soft hover:text-ink"><X size={15} /></button>}
      </form>
      <nav aria-label="Main" className="min-h-0 flex-1 overflow-y-auto no-scrollbar overscroll-contain px-3 pb-3">
        {asked.length ? (
          <div role="group" aria-label="Search results">
            <p className="px-2.5 pt-1 pb-1 text-xs text-soft">{hits.length ? "Screens" : "No screen has that name"}</p>
            {hits.map((h, i) => (
              <Link key={h.href} href={h.href} onClick={() => setQ("")} className={`${item(i === 0)} lg:py-1.5`}>
                <h.icon size={17} aria-hidden className={i === 0 ? "text-brand" : ""} />
                <span className="min-w-0"><span className="block truncate">{h.name}</span>{h.where && <span className="block truncate text-xs font-normal text-soft">{h.where}</span>}</span>
              </Link>
            ))}
            <p className="px-2.5 pt-3 pb-1 text-xs text-soft">Lot or supplier batch</p>
            <Link href={trace} onClick={() => setQ("")} className={`${item(!hits.length)} lg:py-1.5`}>
              <ScanSearch size={17} aria-hidden className={!hits.length ? "text-brand" : ""} /><span className="min-w-0 truncate">Trace “{q.trim()}”</span>
            </Link>
            <p className="px-2.5 pt-3 text-xs text-soft">Enter opens the first one. Esc clears.</p>
          </div>
        ) : (
          <>
            <Link href="/" aria-current={path === "/" ? "page" : undefined} className={item(path === "/")}><House size={17} aria-hidden className={path === "/" ? "text-brand" : ""} />Home</Link>
            {built.map((m) => {
              // The module you are in is open; from Home that is the first one.
              if (m !== (current ?? built[0])) return <Link key={m.code} href={m.href!} className={`${item(false)} mt-3`}><m.icon size={17} aria-hidden />{m.name}</Link>;
              const at = path.split("/")[2] ?? slug(m.screens![0]!.name);
              return (
                <div key={m.code}>
                  <p className="mt-3 px-2.5 font-semibold text-ink">{m.name}</p>
                  {[...new Set(m.screens!.map((sc) => sc.group))].map((g) => (
                    <div key={g} role="group" aria-label={g || m.name}>
                      {g && <p className="px-2.5 pt-2 pb-0.5 text-xs text-soft">{g}</p>}
                      {m.screens!.filter((sc) => sc.group === g).map((sc) => {
                        const here = m === current && (at === slug(sc.name) || m.screens!.length === 1);
                        const n = sc.waiting?.who(me) && counts[m.code]?.[sc.waiting.key];
                        return (
                          <Link key={sc.name} href={`${m.href}/${slug(sc.name)}`} aria-current={here ? "page" : undefined} className={item(here)}>
                            <sc.icon size={17} aria-hidden className={here ? "text-brand" : ""} />{sc.name}
                            {!!n && <span className="ml-auto rounded-full bg-sun px-1.5 text-xs leading-5 font-semibold text-rail">{n}<span className="sr-only"> waiting</span></span>}
                          </Link>
                        );
                      })}
                    </div>
                  ))}
                </div>
              );
            })}
          </>
        )}
      </nav>
      <div className="border-t border-line p-2">
        <Menu
          label={`${me.name}: your account`}
          className="flex w-full items-center gap-2.5 rounded-lg p-2 text-left hover:bg-page"
          button={<>
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sun font-semibold text-rail">{initials(me.name)}</span>
            <span className="min-w-0 flex-1"><span className="block truncate font-medium">{me.name}</span><span className="block truncate text-xs text-soft">{me.position_name}</span></span>
            <ChevronsUpDown size={16} aria-hidden className="text-soft" />
          </>}
          items={account(onPassword)}
        />
      </div>
    </div>
  );
}
