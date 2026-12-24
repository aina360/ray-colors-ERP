export type Row = Record<string, any>;
/** The signed-in person. The database decides what they may do; the screens use this only to leave out what would be refused. */
export type Person = {
  id: string; name: string; username: string; must_change_password: boolean; position_code: string; position_name: string;
  is_head: boolean; is_management: boolean; can_release_qc: boolean; pools_handled: string[];
};
export const keeps = (p: Person, pool: string) => p.is_head || p.pools_handled.includes(pool);
/** Management, or one of these positions. The same rule as the database's _require_position. */
export const isOneOf = (p: Person, ...codes: string[]) => p.is_management || codes.includes(p.position_code);

export class ApiError extends Error {
  constructor(message: string, readonly code: string, readonly field?: string) {
    super(message);
  }
}

async function read(res: Response) {
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(body?.message ?? "The server did not answer. Is it running?", body?.code ?? "SERVER", body?.field);
  return body;
}
export const signedOut = (e: unknown) => e instanceof ApiError && e.code === "SIGNED_OUT";
/**
 * Goes to the sign-in page, and comes back here afterwards. Loads afresh, so nothing of this person
 * stays in memory. Stays put while a form is open: saving it will say what to do, and nothing typed is lost.
 */
export const toSignIn = () => {
  if (document.querySelector("dialog[open] form:not([role=search])")) return;
  window.location.assign(`/sign-in?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
};
export const getList = <T = Row[]>(name: string): Promise<T> =>
  fetch(`/api/${name}`, { cache: "no-store" }).then(read).catch((e) => {
    if (signedOut(e)) toSignIn();
    throw e;
  });
/** A change. When the session has ended it only says so: the typed form must not be lost. */
export const act = <T = { result: unknown }>(action: string, body: unknown): Promise<T> =>
  fetch(`/api/${action}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(read);
/** Sends a file in parts of 1.5 MB, which every proxy lets through. */
export async function sendFile(address: string, id: string, file: File) {
  const step = 1.5 * 1024 * 1024;
  for (let at = 0, part = 1; at < file.size; at += step, part++)
    await fetch(`/api/${address}?id=${id}&part=${part}`, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: await file.slice(at, at + step).arrayBuffer() }).then(read);
}

// Intl formats decimal text exactly, so a weight is never turned into a floating-point number.
const kgFormat = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 3 });
export const kg = (v: string | null | undefined) => (v == null ? "–" : kgFormat.format(v as unknown as number));
const rsFormat = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const rsWhole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
export const wholeRupees = (v: string) => `₹${rsWhole.format(v as unknown as number)}`;
export const rupees = (v: string) => `₹${rsFormat.format(v as unknown as number)}`;
/** Adds weights exactly, in whole grams. Text that is not a weight counts as nothing. */
export const addKg = (list: string[]): string => {
  let g = 0n;
  for (const v of list) {
    const m = /^(\d+)(?:\.(\d{1,3}))?$/.exec(v.trim());
    if (m) g += BigInt(m[1]! + (m[2] ?? "").padEnd(3, "0"));
  }
  const s = g.toString().padStart(4, "0");
  return `${s.slice(0, -3)}.${s.slice(-3)}`;
};
/** The first letters of a name, for the circle beside it. */
export const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
export const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
export const isZero = (v: string) => /^-?0*(\.0*)?$/.test(v);
export const isNegative = (v: string) => v.startsWith("-") && !isZero(v);

const when = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
export const time = (v: string) => when.format(new Date(v));
const dayFormat = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric" });
export const day = (v: string | null) => (v ? dayFormat.format(new Date(`${v}T00:00:00Z`)) : "–");
/** Like addKg, but for weights that may be negative, such as a difference or an adjustment. */
export const sumKg = (list: (string | null | undefined)[]): string => {
  let g = 0n;
  for (const v of list) {
    const m = /^(-?)(\d+)(?:\.(\d{1,3}))?$/.exec((v ?? "").trim());
    if (m) g += (m[1] ? -1n : 1n) * BigInt(m[2]! + (m[3] ?? "").padEnd(3, "0"));
  }
  const neg = g < 0n;
  const s = (neg ? -g : g).toString().padStart(4, "0");
  return `${neg ? "-" : ""}${s.slice(0, -3)}.${s.slice(-3)}`;
};
