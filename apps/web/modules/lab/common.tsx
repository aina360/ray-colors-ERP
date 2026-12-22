"use client";
// Words and figures the Lab screens and the report share.
import type { Row } from "../../shared/lib";
import { Badge } from "../../shared/ui";

type Tone = "plain" | "good" | "warn" | "bad";
export const STATUS: Record<string, { label: string; tone: Tone }> = {
  received: { label: "Received", tone: "warn" }, allocated: { label: "Allocated", tone: "plain" }, testing: { label: "Testing", tone: "plain" },
  review: { label: "To review", tone: "warn" }, passed: { label: "Passed", tone: "good" }, failed: { label: "Failed", tone: "bad" },
  released: { label: "Accepted on deviation", tone: "warn" }, cancelled: { label: "Cancelled", tone: "plain" },
};
export const Status = ({ r }: { r: Row }) => { const s = STATUS[r.status as string]!; return <Badge tone={s.tone}>{s.label}</Badge>; };
export const STAGE: Record<string, string> = {
  initial: "Production, initial", in_process: "Production, in process", final: "Production, final",
  pre_shipment: "Purchase, sample", final_shipment: "Purchase, received goods", check: "Store check",
};
export const isOpen = (r: Row) => ["received", "allocated", "testing", "review"].includes(r.status);
/** Only a final decision on material is worth a paper, and a failed one is never printed. */
export const printable = (r: Row) => ["passed", "released"].includes(r.status) && ["final", "final_shipment", "pre_shipment"].includes(r.stage);

/** 12.5000 → 12.5. Works on the text, so a reading never becomes a floating-point number. */
export const num = (v: string | null | undefined) => (v == null ? "" : v.includes(".") ? v.replace(/\.?0+$/, "") : v);
export const lotOf = (r: Row) => (r.lot_no ? `${r.lot_no}${r.batch_no ? `/${String(r.batch_no).padStart(2, "0")}` : ""}` : "");

/** What a test must give, in words. */
export function specOf(t: Row): string {
  const unit = t.unit ? ` ${t.unit}` : "";
  switch (t.spec_type) {
    case "target": return `${num(t.target)} ± ${num(t.tolerance)}${unit}`;
    case "range": return `${num(t.low)} to ${num(t.high)}${unit}`;
    case "max": return `Max ${num(t.high)}${unit}`;
    case "min": return `Min ${num(t.low)}${unit}`;
    case "judged": return t.expected;
    default: return "For information";
  }
}
export const resultOf = (t: Row, value: string | null, ok: boolean | null) =>
  t.spec_type === "judged" ? (ok == null ? "" : ok ? "Pass" : "Fail") : value == null ? "" : `${num(value)}${t.unit ? ` ${t.unit}` : ""}`;
/** Conditions under which it is measured: 190 °C / 2.16 kg, 2% in LDPE. */
export const howOf = (t: Row) => [t.condition, t.dosage].filter(Boolean).join(" · ");
