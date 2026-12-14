"use client";
import { ArrowRight, Eye, EyeOff, ScanSearch, Scale, ShieldCheck } from "lucide-react";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { act } from "./lib";
import { Logo } from "./mark";
import { Button, inputClass } from "./ui";

function PasswordField({ name, label, hint, complete, value, set, aside, big }: { name: string; label: string; hint?: string; complete: string; value: string; set: (v: string) => void; aside?: ReactNode; big?: boolean }) {
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-3"><label htmlFor={name} className="font-medium">{label}</label>{aside}</div>
      <div className="relative">
        <input
          id={name} name={name} type={shown ? "text" : "password"} autoComplete={complete} autoCapitalize="none" spellCheck={false} required maxLength={200}
          aria-describedby={hint && `${name}-hint`} value={value} onChange={(e) => set(e.target.value)} className={`${inputClass} pr-11 ${big ? "rounded-xl py-2.5" : ""}`}
        />
        <button type="button" aria-label={shown ? "Hide the password" : "Show the password"} onClick={() => setShown(!shown)} className="absolute inset-y-0 right-0 grid w-11 place-items-center text-soft hover:text-ink"><Icon size={18} /></button>
      </div>
      {hint && <p id={`${name}-hint`} className="text-xs text-soft">{hint}</p>}
    </div>
  );
}
const Problem = ({ children }: { children?: string }) => (children ? <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2.5 text-bad">{children}</p> : null);

/** Only a page of this app may follow a sign-in, never an address someone put in a link. */
function nextPage() {
  const url = new URL(new URLSearchParams(window.location.search).get("next") ?? "/", window.location.origin);
  return url.origin === window.location.origin && !url.pathname.startsWith("/sign-in") ? url.pathname + url.search : "/";
}

export function SignIn() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);
  const sending = useRef(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setProblem(undefined);
    try {
      await act("auth/sign-in", { username, password });
      window.location.assign(nextPage());
    } catch (err) {
      setProblem((err as Error).message);
      sending.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1.1fr)_minmax(28rem,1fr)]">
      <aside className="ray relative isolate flex flex-col overflow-hidden px-6 py-8 text-white sm:px-10 lg:px-14 lg:py-12">
        {/* The rings and cross of the R mark, drawn faintly behind. */}
        <div aria-hidden className="absolute -right-40 -bottom-40 -z-10 size-[34rem] rounded-full border-[3rem] border-white/[0.06] lg:size-[46rem]" />
        <div aria-hidden className="absolute -right-10 -bottom-10 -z-10 size-[18rem] rounded-full border border-white/15 lg:size-[26rem]" />
        <div aria-hidden className="absolute top-0 right-[22%] -z-10 h-full w-px bg-white/10" />
        <div aria-hidden className="absolute top-[62%] left-0 -z-10 h-px w-full bg-white/10" />
        <Logo light className="h-16 self-start sm:h-20 lg:h-28" />
        <div className="mt-6 max-w-lg lg:mt-auto">
          <h2 className="text-xl leading-tight font-semibold tracking-tight sm:text-3xl lg:text-[2.6rem]">Every kilogram, from supplier batch to dispatch.</h2>
          <ul className="mt-6 hidden gap-4 text-base text-white/90 lg:grid">
            <li className="flex gap-3"><ShieldCheck size={22} aria-hidden className="shrink-0 text-sun" />Each entry is made in someone&apos;s name, and checked by their head.</li>
            <li className="flex gap-3"><ScanSearch size={22} aria-hidden className="shrink-0 text-sun" />Trace any lot back to the batch it was made from.</li>
            <li className="flex gap-3"><Scale size={22} aria-hidden className="shrink-0 text-sun" />Stock in every pool always adds up to its movements.</li>
          </ul>
        </div>
        <p className="mt-10 hidden text-sm text-white/70 lg:block">Ray Masterbatches &amp; Compounds</p>
      </aside>
    <main className="grid place-items-center bg-page px-5 py-10 sm:px-12">
      <form onSubmit={submit} method="post" className="grid w-full max-w-sm gap-5">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Welcome back</h1>
          <p className="mt-1.5 text-base text-soft">Sign in to Ray Colors ERP.</p>
        </div>
        <div className="grid gap-1.5">
          <label htmlFor="username" className="font-medium">Username</label>
          <input id="username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={200} placeholder="for example rm.incharge"
            value={username} onChange={(e) => setUsername(e.target.value)} className={`${inputClass} rounded-xl py-2.5 placeholder:text-edge`} />
        </div>
        <PasswordField name="password" label="Password" complete="current-password" value={password} set={setPassword} big
          aside={<button type="button" onClick={() => setForgot(!forgot)} aria-expanded={forgot} className="font-medium text-brand hover:underline">Forgot?</button>} />
        {forgot && <p className="-mt-2 rounded-lg bg-brand-soft px-3 py-2.5 text-brand-deep">Ask Management. They can give you a new password in Setup → People.</p>}
        <Problem>{problem}</Problem>
        <Button type="submit" tone="main" disabled={busy} className="justify-center rounded-xl py-3 text-base">{busy ? "Signing in…" : <>Sign in<ArrowRight size={18} aria-hidden /></>}</Button>
        <p className="border-t border-line pt-5 text-center text-soft">No username yet? <span className="font-medium text-brand">Ask Management.</span></p>
      </form>
    </main>
    </div>
  );
}

export function ChangePassword({ first, onDone }: { first?: boolean; onDone: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setProblem(undefined);
    try {
      await act("auth/change-password", { current, next });
      onDone();
    } catch (err) {
      setProblem((err as Error).message);
      sending.current = false;
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} method="post" className="grid gap-4">
      <PasswordField name="current" label={first ? "Temporary password" : "Current password"} complete="current-password" value={current} set={setCurrent} />
      <PasswordField name="next" label="New password" hint="At least 10 characters. A few words together are easy to remember and hard to guess." complete="new-password" value={next} set={setNext} />
      <Problem>{problem}</Problem>
      <Button type="submit" tone="main" disabled={busy} className="justify-center py-2.5">{busy ? "Saving…" : "Save password"}</Button>
    </form>
  );
}
