// What the salary screens share. Money stays text from the database until it is printed.
import { rupees, type Row } from "../../shared/lib";
import { Badge } from "../../shared/ui";

export const rs = (v: string | null | undefined) => (v == null ? "–" : v.startsWith("-") ? `-${rupees(v.slice(1))}` : rupees(v));
export const has = (v: string | null | undefined) => v != null && Number(v) !== 0;
/** 26.0 → 26 */
export const plain = (v: string | number | null | undefined) => (v == null ? "" : String(v).replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1"));

const monthName = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "short", year: "numeric" });
export const monthOf = (d: string) => monthName.format(new Date(`${d.slice(0, 7)}-01T00:00:00Z`));
/** This month and the ones before it, newest first, as 2026-12. India's date, whatever the computer says. */
export function months(count = 6): string[] {
  const now = new Date(Date.now() + 5.5 * 36e5);
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
}
export const GROUP = { SF: "SF, monthly staff", VS: "VS, daily wage" } as const;

export function RunStatus({ r }: { r: Row }) {
  if (r.status === "approved") return r.to_pay > 0 ? <Badge tone="warn">To be paid</Badge> : <Badge tone="good">Paid</Badge>;
  if (r.status === "submitted") return <Badge tone="warn">Waiting for approval</Badge>;
  return r.return_note ? <Badge tone="bad">Returned to HR</Badge> : <Badge>With HR</Badge>;
}
