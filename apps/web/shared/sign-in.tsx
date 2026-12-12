"use client";
import { Eye, EyeOff } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { act } from "./lib";
import { Logo } from "./mark";
import { Button, inputClass } from "./ui";

function PasswordField({ name, label, hint, complete, value, set }: { name: string; label: string; hint?: string; complete: string; value: string; set: (v: string) => void }) {
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;
  return (
    <div className="grid gap-1.5">
      <label htmlFor={name} className="font-medium">{label}</label>
      <div className="relative">
        <input
          id={name} name={name} type={shown ? "text" : "password"} autoComplete={complete} autoCapitalize="none" spellCheck={false} required maxLength={200}
          aria-describedby={hint && `${name}-hint`} value={value} onChange={(e) => set(e.target.value)} className={`${inputClass} pr-11`}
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
  const sending = useRef(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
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
    <div className="ray grid min-h-dvh grid-rows-[30dvh_1fr] lg:grid-cols-[minmax(0,1.25fr)_minmax(26rem,1fr)] lg:grid-rows-1">
      <div className="grid place-items-center p-6">
        <Logo light className="h-24 sm:h-32 lg:h-52" />
      </div>
      <main className="grid content-start rounded-t-3xl bg-panel px-6 py-9 sm:px-12 lg:content-center lg:rounded-none lg:px-16">
        <form onSubmit={submit} method="post" className="mx-auto grid w-full max-w-sm gap-5">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">Ray Colors ERP</h1>
            <p className="mt-1 text-base text-soft">Sign in to enter and check stock.</p>
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="username" className="font-medium">Username</label>
            <input id="username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={200} value={username} onChange={(e) => setUsername(e.target.value)} className={inputClass} />
          </div>
          <PasswordField name="password" label="Password" complete="current-password" value={password} set={setPassword} />
          <Problem>{problem}</Problem>
          <Button type="submit" tone="main" disabled={busy} className="justify-center py-3 text-base">{busy ? "Signing in…" : "Sign in"}</Button>
          <p className="text-soft">Forgot your password, or have no username? Ask Management. They can give you a new one in Setup.</p>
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
