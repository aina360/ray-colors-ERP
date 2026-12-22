// The charts, drawn as plain SVG in the RAY colours, in the style of the Paces dashboard: soft dashed grid,
// rounded bar ends, a smooth line over a faded area, a ring with the total inside. Every mark has a tooltip
// with its exact figure. The shape is a drawing, so a rounded height is fine; the figures in the tooltips are exact.
import type { ReactNode } from "react";

export const colors = { purple: "#4a3187", violet: "#8a67d6", magenta: "#943573", red: "#c53a47", sun: "#f5b324", teal: "#12968f", soft: "#cdb7ef" };

/** A tidy top for an axis: 1, 2, 2.5, 5 or 10 times a power of ten, and the grid lines under it. */
export function niceMax(v: number, lines = 4) {
  if (v <= 0) return { max: 1, step: 1 / lines };
  const raw = v / lines, pow = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * pow >= raw) ?? 10) * pow;
  return { max: step * lines, step };
}
export const short = (v: number) => (v >= 1e7 ? `${+(v / 1e7).toFixed(1)}Cr` : v >= 1e5 ? `${+(v / 1e5).toFixed(1)}L` : v >= 1e3 ? `${+(v / 1e3).toFixed(1)}k` : `${+v.toFixed(1)}`);

/** A line over a faded area, one point for each label. */
export function AreaChart({ points, color = colors.purple, label, format }: { points: { label: string; value: number; text: string }[]; color?: string; label: string; format?: (v: number) => string }) {
  const W = 640, H = 330, L = 46, R = 14, T = 14, B = 30;
  const { max, step } = niceMax(Math.max(0, ...points.map((p) => p.value)));
  const x = (i: number) => L + (points.length < 2 ? (W - L - R) / 2 : (i / (points.length - 1)) * (W - L - R));
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const xy = points.map((p, i) => [x(i), y(p.value)] as const);
  // A smooth curve through the points that never dips below its neighbours.
  const curve = xy.map(([px, py], i) => {
    if (i === 0) return `M${px},${py}`;
    const [qx, qy] = xy[i - 1]!;
    const mid = (px + qx) / 2;
    return `C${mid},${qy} ${mid},${py} ${px},${py}`;
  }).join(" ");
  const id = `area-${label.replace(/\W/g, "")}`;
  const grid = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);
  const every = Math.ceil(points.length / 7);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="h-auto w-full">
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={color} stopOpacity="0.28" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
      {grid.map((g) => (
        <g key={g}>
          <line x1={L} x2={W - R} y1={y(g)} y2={y(g)} stroke="var(--color-line)" strokeDasharray="4 4" />
          <text x={L - 8} y={y(g) + 4} textAnchor="end" className="fill-soft text-[11px]">{(format ?? short)(g)}</text>
        </g>
      ))}
      {points.length > 1 && <path d={`${curve} L${x(points.length - 1)},${y(0)} L${x(0)},${y(0)} Z`} fill={`url(#${id})`} />}
      <path d={curve} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" />
      {points.map((p, i) => (
        <g key={p.label} className="group">
          <rect x={x(i) - (W - L - R) / Math.max(1, points.length - 1) / 2} y={T} width={(W - L - R) / Math.max(1, points.length - 1)} height={H - T - B} fill="transparent"><title>{`${p.label}: ${p.text}`}</title></rect>
          <circle cx={x(i)} cy={xy[i]![1]} r="4" fill="var(--color-panel)" stroke={color} strokeWidth="2.5" className={p.value > 0 ? "opacity-0 group-hover:opacity-100" : "opacity-0"} />
          {i % every === 0 && <text x={x(i)} y={H - 8} textAnchor="middle" className="fill-soft text-[11px]">{p.label}</text>}
        </g>
      ))}
    </svg>
  );
}

/** A name broken into lines no longer than a width, at the spaces. */
const wrap = (name: string, width: number) =>
  name.split(" ").reduce<string[]>((lines, w) => (lines.length && `${lines.at(-1)} ${w}`.length <= width ? [...lines.slice(0, -1), `${lines.at(-1)} ${w}`] : [...lines, w]), []).slice(0, 4);

/** Columns in groups, one group for each name, one column for each series. */
export function Columns({ groups, series, label }: { groups: { name: string; values: number[]; texts: string[] }[]; series: { name: string; color: string }[]; label: string }) {
  const W = 560, H = 270, L = 46, R = 8, T = 12, B = 62;
  const { max, step } = niceMax(Math.max(0, ...groups.flatMap((g) => g.values)));
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const slot = (W - L - R) / groups.length, bar = Math.min(26, (slot - 18) / series.length - 2);
  const grid = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="h-auto w-full">
      {grid.map((g) => (
        <g key={g}>
          <line x1={L} x2={W - R} y1={y(g)} y2={y(g)} stroke="var(--color-line)" strokeDasharray="4 4" />
          <text x={L - 8} y={y(g) + 4} textAnchor="end" className="fill-soft text-[11px]">{short(g)}</text>
        </g>
      ))}
      {groups.map((g, gi) => {
        const start = L + gi * slot + (slot - series.length * (bar + 2) + 2) / 2;
        return (
          <g key={g.name}>
            {g.values.map((v, si) => (
              <rect key={series[si]!.name} x={start + si * (bar + 2)} y={Math.min(y(v), y(0) - (v > 0 ? 3 : 0))} width={bar} height={Math.max(v > 0 ? 3 : 0, y(0) - y(v))} rx="4" fill={series[si]!.color} className="hover:opacity-80">
                <title>{`${g.name}, ${series[si]!.name}: ${g.texts[si]}`}</title>
              </rect>
            ))}
            {wrap(g.name, Math.max(10, Math.floor(slot / 6.2))).map((line, li) => (
              <text key={line} x={L + gi * slot + slot / 2} y={H - 44 + li * 13} textAnchor="middle" className="fill-soft text-[10.5px]">{line}</text>
            ))}
          </g>
        );
      })}
    </svg>
  );
}

/** A ring split into named parts, with the total inside. */
export function Donut({ parts, total, label }: { parts: { name: string; value: number; color: string; text: string }[]; total: ReactNode; label: string }) {
  const r = 70, around = 2 * Math.PI * r, all = parts.reduce((a, p) => a + p.value, 0), gap = all > 0 ? 2.5 : 0;
  let at = 0;
  return (
    <svg viewBox="0 0 200 200" role="img" aria-label={label} className="mx-auto h-auto w-full max-w-60">
      <circle cx="100" cy="100" r={r} fill="none" stroke="var(--color-line)" strokeWidth="22" />
      {parts.filter((p) => p.value > 0).map((p) => {
        const len = (p.value / all) * around;
        const el = (
          <circle key={p.name} cx="100" cy="100" r={r} fill="none" stroke={p.color} strokeWidth="22" transform="rotate(-90 100 100)"
            strokeDasharray={`${Math.max(0.5, len - gap)} ${around}`} strokeDashoffset={-at} className="transition-opacity hover:opacity-80">
            <title>{`${p.name}: ${p.text}`}</title>
          </circle>
        );
        at += len;
        return el;
      })}
      {total}
    </svg>
  );
}

/** Colour and name beside each other, for any chart that has more than one series. */
export const Key = ({ items }: { items: { name: string; color: string }[] }) => (
  <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-soft">
    {items.map((i) => <li key={i.name} className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-full" style={{ background: i.color }} />{i.name}</li>)}
  </ul>
);
