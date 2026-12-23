"use client";
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, ClipboardCheck, House, KeyRound, LogOut, Menu as MenuIcon, ScanSearch, Search, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { modules, slug } from "../modules/registry";
import { act, getList, signedOut, type Person, type Row } from "./lib";
import { Logo, Mark } from "./mark";
import { mayEnter, NewEntry, NewEntryButton } from "./new-entry";
import { Notifications } from "./notifications";
import { ChangePassword } from "./sign-in";
import { Menu, Modal } from "./ui";

const Me = createContext<{ me: Person; reload: () => void; newEntry?: () => void } | null>(null);
/** The signed-in person, reload() to refresh the counts in the menu after a change, and newEntry() to open the New entry menu, for who may enter anything. */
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
  const [entering, setEntering] = useState(false);
  // The side menu can be folded away on a computer; the choice is kept on this computer.
  const [folded, setFolded] = useState(false);
  useEffect(() => setFolded(localStorage.getItem("menu-folded") === "1"), []);
  const fold = (v: boolean) => { setFolded(v); localStorage.setItem("menu-folded", v ? "1" : "0"); };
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

  const newEntry = mayEnter(me) ? () => setEntering(true) : undefined;
  return (
    <Me value={{ me, reload, newEntry }}>
      <div className={`relative lg:grid lg:h-dvh lg:overflow-hidden print:block print:h-auto print:overflow-visible ${folded ? "lg:grid-cols-[minmax(0,1fr)]" : "lg:grid-cols-[17.5rem_minmax(0,1fr)]"}`}>
        <aside aria-label="Side menu" className={`hidden h-dvh overflow-hidden print:hidden ${folded ? "" : "lg:block"}`}><Nav me={me} counts={counts} path={path} /></aside>
        <button type="button" aria-label={folded ? "Show the side menu" : "Fold the side menu away"} onClick={() => fold(!folded)}
          style={{ left: folded ? "0.5rem" : "16.4rem" }} className="absolute top-[6.4rem] z-30 hidden size-7 place-items-center rounded-full border border-white/30 bg-rail text-white shadow-md hover:bg-brand-deep lg:grid print:hidden">
          {folded ? <ChevronRight size={15} aria-hidden /> : <ChevronLeft size={15} aria-hidden />}
        </button>
        <dialog
          ref={drawer} aria-label="Menu" onClick={(e) => e.target === e.currentTarget && drawer.current?.close()}
          className="m-0 h-dvh max-h-none w-[min(19rem,88vw)] max-w-none overflow-hidden bg-rail p-0 text-white"
        >
          <button type="button" aria-label="Close the menu" className="absolute top-4 right-3 z-10 rounded-lg p-2 text-white hover:bg-white/10" onClick={() => drawer.current?.close()}><X size={20} /></button>
          <Nav me={me} counts={counts} path={path} onFinder />
        </dialog>
        <div ref={page} className="no-scrollbar lg:h-dvh lg:overflow-y-auto lg:overscroll-contain print:h-auto print:overflow-visible">
          <Topbar me={me} counts={counts} folded={folded} onMenu={() => (window.matchMedia("(min-width: 1024px)").matches ? fold(false) : drawer.current?.showModal())} onPassword={() => setChanging(true)} onNew={newEntry} />
          <main className="mx-auto grid w-full max-w-[92rem] grid-cols-[minmax(0,1fr)] content-start gap-4 px-4 py-5 sm:px-6 lg:px-8 lg:py-6 print:max-w-none print:p-0">{children}</main>
        </div>
      </div>
      {entering && <NewEntry me={me} onClose={() => setEntering(false)} />}
      {changing && (
        <Modal title="Change your password" onClose={() => setChanging(false)}>
          <p className="mb-4 text-soft">Every other phone or computer you are signed in on will be signed out.</p>
          <ChangePassword onDone={() => setChanging(false)} />
        </Modal>
      )}
    </Me>
  );
}

type Hit = { name: string; where: string; href: string; icon: LucideIcon; who?: (p: Person) => boolean };
/** The pages of a module that are for this person. */
const screensOf = (m: (typeof built)[number], me: Person) => (m.who && !m.who(me) ? [] : m.screens!.filter((sc) => !sc.who || sc.who(me)));
const screens: Hit[] = [
  { name: "Home", where: "", href: "/", icon: House },
  ...built.flatMap((m) => m.screens!.map((sc) => ({ name: sc.name, where: [m.name, sc.group].filter(Boolean).join(" · "), href: `${m.href}/${slug(sc.name)}`, icon: sc.icon, who: (p: Person) => screensOf(m, p).includes(sc) }))),
];
const words = (t: string) => t.toLowerCase().split(/\s+/).filter(Boolean);

/** Search for a screen by its name, or trace a lot or batch number. Its answers drop down under the box. Ctrl+K jumps to it. */
function Finder({ className = "", shortcut }: { className?: string; shortcut?: boolean }) {
  const router = useRouter();
  const { me } = useMe();
  const box = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const asked = words(q);
  const hits = asked.length ? screens.filter((h) => (!h.who || h.who(me)) && asked.every((w) => `${h.name} ${h.where}`.toLowerCase().includes(w))).slice(0, 8) : [];
  const go = (href: string) => { setQ(""); router.push(href); };
  const trace = `/store/trace?record=${encodeURIComponent(q.trim())}`;
  const find = (e: FormEvent) => {
    e.preventDefault();
    if (q.trim()) go(hits[0]?.href ?? trace);
  };
  useEffect(() => {
    if (!shortcut) return;
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); box.current?.focus(); box.current?.select(); } };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [shortcut]);
  const row = (first: boolean) => `flex items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium ${first ? "bg-brand-soft text-brand-deep" : "hover:bg-page"}`;
  return (
    <form onSubmit={find} role="search" className={`relative ${className}`}>
      <Search size={16} aria-hidden className="absolute top-1/2 left-3.5 -translate-y-1/2 text-soft" />
      <input
        ref={box} aria-label="Find a screen, or trace a lot or batch" placeholder="Find a screen, lot or batch" autoComplete="off" value={q}
        onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setQ("")}
        className="w-full rounded-xl border border-line bg-page py-2.5 pr-20 pl-10 placeholder:text-soft max-sm:text-base"
      />
      {q ? <button type="button" aria-label="Clear the search" onClick={() => setQ("")} className="absolute top-1/2 right-2 grid size-7 -translate-y-1/2 place-items-center rounded text-soft hover:text-ink"><X size={15} /></button>
        : shortcut && <kbd aria-hidden className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 rounded-md border border-line bg-panel px-1.5 py-0.5 text-[0.6875rem] text-soft max-md:hidden">Ctrl K</kbd>}
      {asked.length > 0 && (
        <div role="group" aria-label="Search results" className="absolute top-full right-0 left-0 z-30 mt-2 rounded-xl border border-line bg-panel p-1.5 text-ink shadow-lg">
          <p className="px-2.5 pt-1 pb-1 text-xs text-soft">{hits.length ? "Screens" : "No screen has that name"}</p>
          {hits.map((h, i) => (
            <Link key={h.href} href={h.href} onClick={() => setQ("")} className={row(i === 0)}>
              <h.icon size={17} aria-hidden className={i === 0 ? "text-brand" : "text-soft"} />
              <span className="min-w-0"><span className="block truncate">{h.name}</span>{h.where && <span className="block truncate text-xs font-normal text-soft">{h.where}</span>}</span>
            </Link>
          ))}
          <p className="px-2.5 pt-2 pb-1 text-xs text-soft">Lot or supplier batch</p>
          <Link href={trace} onClick={() => setQ("")} className={row(!hits.length)}>
            <ScanSearch size={17} aria-hidden className={!hits.length ? "text-brand" : "text-soft"} /><span className="min-w-0 truncate">Trace “{q.trim()}”</span>
          </Link>
          <p className="px-2.5 pt-1 pb-1 text-xs text-soft">Enter opens the first one. Esc clears.</p>
        </div>
      )}
    </form>
  );
}

/** What waits for this person in one module, added up over its pages. */
const waitsIn = (me: Person, counts: Record<string, Row>, m: (typeof built)[number]) =>
  m.screens!.reduce((n, sc) => n + (sc.waiting?.who(me) ? Number(counts[m.code]?.[sc.waiting.key] ?? 0) : 0), 0);
const waitingFor = (me: Person, counts: Record<string, Row>) => built.reduce((all, m) => all + waitsIn(me, counts, m), 0);

/**
 * The side menu. Each module is a row with its icon in a tile; a module with several pages folds open to them,
 * with a line down the side, and one with a single page is a plain link. The module you are in is open and outlined.
 */
function Nav({ me, counts, path, onFinder }: { me: Person; counts: Record<string, Row>; path: string; onFinder?: boolean }) {
  const current = built.find((m) => path.split("/")[1] === m.href!.slice(1));
  const [open, setOpen] = useState<Set<string>>(() => new Set([(current ?? built[0])!.code]));
  const [filter, setFilter] = useState("");
  // Going into a module, from the New entry menu or a link, opens it. Folding it shut afterwards is the person's choice.
  useEffect(() => { if (current) setOpen((o) => (o.has(current.code) ? o : new Set(o).add(current.code))); }, [current]);
  const toggle = (code: string) => setOpen((o) => { const n = new Set(o); if (!n.delete(code)) n.add(code); return n; });
  const asked = words(filter);
  const matches = (text: string) => asked.every((w) => text.toLowerCase().includes(w));
  const row = (here: boolean, outlined = false) =>
    `flex w-full items-center gap-3 rounded-xl border px-2 py-2 text-left font-semibold transition-colors ${outlined ? "border-white/45 bg-white/5 text-white" : here ? "border-transparent bg-white/15 text-white" : "border-transparent text-white/85 hover:bg-white/10 hover:text-white"}`;
  const tile = (Icon: LucideIcon, hot: boolean) => <span aria-hidden className={`grid size-8 shrink-0 place-items-center rounded-lg ${hot ? "bg-white/20" : "bg-white/10"}`}><Icon size={17} /></span>;
  const badge = (n: number) => !!n && <span className="ml-auto rounded-full bg-sun px-1.5 text-xs leading-5 font-semibold text-rail">{n}<span className="sr-only"> waiting</span></span>;
  return (
    <div className="flex h-full flex-col bg-rail text-white">
      <div aria-hidden className="ray h-1 shrink-0" />
      <Link href="/" aria-label="Home" className="flex items-center gap-3 px-4 pt-4 pb-3">
        <span className="grid h-11 w-14 shrink-0 place-items-center rounded-xl bg-white px-1.5"><Mark className="h-7" /></span>
        <span className="min-w-0"><span className="block truncate font-bold tracking-wide">RAY MASTERBATCHES</span><span className="mt-0.5 flex items-center gap-1.5 text-xs text-white/70"><span aria-hidden className="size-1.5 rounded-full bg-emerald-400" />Ray Colors ERP</span></span>
      </Link>
      {onFinder ? <Finder className="mx-3 mb-3 text-ink" /> : (
        <div className="relative mx-3 mb-3">
          <Search size={16} aria-hidden className="absolute top-1/2 left-3.5 -translate-y-1/2 text-white/60" />
          <input aria-label="Search modules" placeholder="Search modules…" autoComplete="off" value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setFilter("")}
            className="w-full rounded-xl border border-white/15 bg-white/10 py-2.5 pr-9 pl-10 text-white placeholder:text-white/60" />
          {filter && <button type="button" aria-label="Clear the module search" onClick={() => setFilter("")} className="absolute top-1/2 right-2 grid size-7 -translate-y-1/2 place-items-center rounded text-white/70 hover:text-white"><X size={15} /></button>}
        </div>
      )}
      <nav aria-label="Main" className="min-h-0 flex-1 overflow-y-auto no-scrollbar overscroll-contain px-3 pb-4">
        {(!asked.length || matches("home")) && (
          <Link href="/" aria-current={path === "/" ? "page" : undefined} className={row(path === "/")}>{tile(House, path === "/")}Home<ChevronRight size={16} aria-hidden className="ml-auto text-white/60" /></Link>
        )}
        {built.map((m) => {
          const own = screensOf(m, me);
          if (!own.length) return null;
          const at = path.split("/")[2] ?? slug(own[0]!.name);
          const inside = m === current;
          const waits = waitsIn(me, counts, m);
          const all = !asked.length || matches(m.name);
          const pages = own.filter((sc) => all || matches(sc.name));
          if (!pages.length) return null;
          // One page: nothing to fold open, unless the module is only a heading for it, as Integrations is.
          if (own.length === 1 && (m.screens!.length > 1 || own[0]!.name === m.name)) {
            const sc = own[0]!;
            return (
              <Link key={m.code} href={`${m.href}/${slug(sc.name)}`} aria-current={inside ? "page" : undefined} className={`${row(inside)} mt-1`}>
                {tile(m.icon, inside)}{m.name}{badge(waits)}<ChevronRight size={16} aria-hidden className={`${waits ? "ml-2" : "ml-auto"} text-white/60`} />
              </Link>
            );
          }
          const shut = !asked.length && !open.has(m.code);
          const id = `menu-${m.code}`;
          return (
            <div key={m.code} className="mt-1">
              <button type="button" aria-expanded={!shut} aria-controls={id} onClick={() => toggle(m.code)} className={row(false, inside && !shut)}>
                {tile(m.icon, inside)}{m.name}
                {shut && badge(waits)}
                <ChevronDown size={16} aria-hidden className={`${shut && waits ? "ml-2" : "ml-auto"} shrink-0 text-white/60 transition-transform ${shut ? "" : "rotate-180"}`} />
              </button>
              <div id={id} hidden={shut} role="group" aria-label={m.name} className="mt-1 mb-2 ml-[1.35rem] border-l border-white/20 pl-3">
                {[...new Set(pages.map((sc) => sc.group))].map((g) => (
                  <div key={g} role="group" aria-label={g || m.name}>
                    {g && <p className="px-2 pt-2.5 pb-0.5 text-xs text-white/50">{g}</p>}
                    {pages.filter((sc) => sc.group === g).map((sc) => {
                      const here = inside && at === slug(sc.name);
                      const n = sc.waiting?.who(me) && counts[m.code]?.[sc.waiting.key];
                      return (
                        <Link key={sc.name} href={`${m.href}/${slug(sc.name)}`} aria-current={here ? "page" : undefined}
                          className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[0.9375rem] transition-colors ${here ? "bg-white/15 font-semibold text-white" : "text-white/75 hover:bg-white/10 hover:text-white"}`}>
                          <sc.icon size={16} aria-hidden className={here ? "text-sun" : ""} />{sc.name}{badge(Number(n))}
                        </Link>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
        {asked.length > 0 && !built.some((m) => screensOf(m, me).length && (matches(m.name) || screensOf(m, me).some((sc) => matches(sc.name)))) && !matches("home") && <p className="px-3 pt-3 text-white/60">No module or page has that name.</p>}
      </nav>
    </div>
  );
}

/** The white bar along the top: back, search, Add, what waits for you, notifications and your account. */
function Topbar({ me, counts, folded, onMenu, onPassword, onNew }: { me: Person; counts: Record<string, Row>; folded: boolean; onMenu: () => void; onPassword: () => void; onNew?: () => void }) {
  const router = useRouter();
  const waiting = waitingFor(me, counts);
  const round = "relative grid size-10 shrink-0 place-items-center rounded-full";
  return (
    <header className="sticky top-0 z-20 flex items-center gap-2 bg-panel px-3 py-2 shadow-[0_1px_4px_rgb(35_20_54/0.1)] sm:gap-3 sm:px-6 lg:h-[4.25rem] print:hidden">
      <button type="button" aria-label="Open the menu" className={`${round} bg-brand text-white ${folded ? "" : "lg:hidden"}`} onClick={onMenu}><MenuIcon size={20} /></button>
      <button type="button" aria-label="Go back" onClick={() => router.back()} className={`${round} border border-line bg-panel text-soft hover:text-ink max-sm:hidden`}><ArrowLeft size={18} aria-hidden /></button>
      <Link href="/" aria-label="Home" className="flex items-center sm:hidden"><Mark className="h-8" /></Link>
      <Finder shortcut className="hidden max-w-xl flex-1 sm:block" />
      <div className="ml-auto flex items-center gap-2 sm:gap-3">
        {onNew && <NewEntryButton onClick={onNew} />}
        <Link href="/#waiting-for-you" aria-label={waiting ? `${waiting} waiting for you` : "Nothing is waiting for you"} className={`${round} bg-page text-soft hover:text-ink max-sm:hidden`}>
          <ClipboardCheck size={19} aria-hidden />
          {waiting > 0 && <span aria-hidden className="absolute -top-1 -right-1 min-w-5 rounded-full bg-sun px-1 text-center text-[0.6875rem] leading-5 font-semibold text-rail">{waiting}</span>}
        </Link>
        <Notifications />
        <span aria-hidden className="hidden h-8 w-px bg-line sm:block" />
        <Menu
          label={`${me.name}: your account`}
          className="flex items-center gap-2.5 rounded-full p-1 text-left hover:bg-page sm:pr-3"
          button={<>
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-rail font-semibold text-white">{initials(me.name)}</span>
            <span className="hidden min-w-0 sm:block"><span className="block max-w-44 truncate text-sm leading-tight font-bold tracking-wide text-brand-deep uppercase">{me.name}</span><span className="block max-w-44 truncate text-xs text-soft">{me.position_name}</span></span>
            <ChevronDown size={15} aria-hidden className="hidden text-soft sm:block" />
          </>}
          items={account(onPassword)}
        />
      </div>
    </header>
  );
}
