import { useEffect, useId, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { cn } from "../../../lib/utils.js";

/**
 * Dashboard charts, dependency-free (SVG + motion), in the same style as components/ui/Charts.jsx:
 *   <Sparkline>   tiny trend under a KPI
 *   <BarChart>    vertical bars over time — grouped or stacked — with a per-column tooltip
 *   <Donut>       share of a whole, with an interactive legend
 *   <SegmentBar>  one stacked bar (e.g. debt by age)
 * Series colours: --viz-1..6 in a fixed order (validated light + dark). Text always uses text tokens.
 */

export const VIZ = ["var(--viz-1)", "var(--viz-2)", "var(--viz-3)", "var(--viz-4)", "var(--viz-5)", "var(--viz-6)"];

function useWidth() {
    const ref = useRef(null);
    const [width, setWidth] = useState(0);
    useEffect(() => {
        const el = ref.current;
        if (!el) return undefined;
        const ro = new ResizeObserver(([e]) => setWidth((w) => (Math.round(e.contentRect.width) === w ? w : Math.round(e.contentRect.width))));
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    return [ref, width];
}

function niceMax(v) {
    if (v <= 0) return 1;
    const exp = 10 ** Math.floor(Math.log10(v));
    const n = v / exp;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 3 ? 3 : n <= 4 ? 4 : n <= 5 ? 5 : n <= 6 ? 6 : n <= 8 ? 8 : 10) * exp;
}
export const compact = (v) => (Math.abs(v) >= 1_000_000 ? `${+(v / 1_000_000).toFixed(1)}M` : Math.abs(v) >= 1000 ? `${+(v / 1000).toFixed(1)}k` : `${+(+v).toFixed(Math.abs(v) < 10 && v % 1 ? 1 : 0)}`);

/* ─── Sparkline ──────────────────────────────────────────────────────────────────────────────── */

export function Sparkline({ values, className, color = "var(--tone)" }) {
    const reduce = useReducedMotion();
    const gid = useId().replace(/:/g, "");
    const pts = values?.length ? values : [];
    if (pts.length < 2) return <div className={cn("h-10", className)} aria-hidden />;
    const W = 120;
    const H = 36;
    const min = Math.min(...pts);
    const max = Math.max(...pts);
    const span = max - min || 1;
    const xy = pts.map((v, i) => [(i / (pts.length - 1)) * W, H - 3 - ((v - min) / span) * (H - 6)]);
    const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
    return (
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={cn("h-10 w-full overflow-visible", className)} aria-hidden>
            <defs>
                <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={color} stopOpacity="0.32" />
                    <stop offset="100%" stopColor={color} stopOpacity="0" />
                </linearGradient>
            </defs>
            <motion.path d={`${line}L${W},${H}L0,${H}Z`} fill={`url(#${gid})`} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.8, delay: 0.4 }} />
            <motion.path d={line} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.1, ease: "easeInOut" }} />
        </svg>
    );
}

/* ─── Bar chart ──────────────────────────────────────────────────────────────────────────────── */

/**
 * @param {{ data: object[], x: string, series: { key, label, color }[], stacked?: boolean, format: (v)=>string,
 *           formatX: (x, long?)=>string, height?: number, caption: string }} props
 */
export function BarChart({ data, x, series, stacked = false, format, formatX, height = 240, caption }) {
    const [ref, width] = useWidth();
    const reduce = useReducedMotion();
    const [hover, setHover] = useState(null);
    const pad = { top: 12, right: 8, bottom: 28, left: 44 };
    const w = Math.max(width - pad.left - pad.right, 10);
    const h = height - pad.top - pad.bottom;
    const max = useMemo(() => niceMax(Math.max(0, ...data.map((d) => (stacked ? series.reduce((a, s) => a + Math.max(0, d[s.key] ?? 0), 0) : Math.max(0, ...series.map((s) => d[s.key] ?? 0)))))), [data, series, stacked]);
    const band = w / Math.max(data.length, 1);
    const inner = Math.min(band * 0.72, stacked ? 34 : 18 * series.length + 4);
    const barW = stacked ? inner : Math.max((inner - 2 * (series.length - 1)) / series.length, 2);
    const Y = (v) => (Math.max(v, 0) / max) * h;
    const ticks = [0, 0.5, 1].map((t) => t * max);
    const every = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(w / 70))));
    const at = hover === null ? null : data[hover];

    return (
        <div ref={ref} className="relative w-full select-none">
            {width > 0 && (
                <svg width={width} height={height} role="img" aria-label={caption} className="block" onMouseLeave={() => setHover(null)}>
                    <g transform={`translate(${pad.left},${pad.top})`}>
                        {ticks.map((t) => (
                            <g key={t}>
                                <line x1={0} x2={w} y1={h - Y(t)} y2={h - Y(t)} stroke="var(--line)" strokeDasharray={t ? "3 4" : undefined} />
                                <text x={-8} y={h - Y(t)} dy="0.32em" textAnchor="end" className="fill-fg-subtle text-[11px] tabular">
                                    {compact(t)}
                                </text>
                            </g>
                        ))}
                        {data.map((d, i) => {
                            const x0 = i * band + (band - inner) / 2;
                            let acc = 0;
                            return (
                                <g key={d[x] ?? i} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0} className="outline-none" aria-label={`${formatX(d[x], true)}: ${series.map((s) => `${s.label} ${format(d[s.key] ?? 0)}`).join(", ")}`}>
                                    <rect x={i * band} y={0} width={band} height={h} fill={hover === i ? "var(--surface-2)" : "transparent"} opacity={0.7} />
                                    {series.map((s, si) => {
                                        const v = Math.max(0, d[s.key] ?? 0);
                                        const bh = Y(v);
                                        const bx = stacked ? x0 : x0 + si * (barW + 2);
                                        const by = h - acc - bh;
                                        if (stacked) acc += bh + (bh > 0 ? 2 : 0); // 2px surface gap between segments
                                        if (bh <= 0) return null;
                                        const r = Math.min(4, barW / 2, bh / 2);
                                        return (
                                            <motion.rect
                                                key={s.key}
                                                x={bx}
                                                width={barW}
                                                rx={r}
                                                fill={s.color}
                                                initial={reduce ? false : { y: h, height: 0 }}
                                                animate={{ y: by, height: bh }}
                                                transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1], delay: Math.min(i * 0.025, 0.5) }}
                                                opacity={hover === null || hover === i ? 1 : 0.55}
                                            />
                                        );
                                    })}
                                    {i % every === 0 && (
                                        <text x={i * band + band / 2} y={h + 18} textAnchor="middle" className="fill-fg-subtle text-[11px]">
                                            {formatX(d[x])}
                                        </text>
                                    )}
                                </g>
                            );
                        })}
                    </g>
                </svg>
            )}
            {at && (
                <div
                    className="pointer-events-none absolute top-1 z-10 min-w-40 rounded-xl border border-line bg-elevated/95 px-3 py-2 text-xs shadow-pop backdrop-blur"
                    style={(hover + 0.5) * band + pad.left > width / 2 ? { right: width - (hover * band + pad.left) + 6 } : { left: (hover + 1) * band + pad.left + 6 }}
                    role="status"
                >
                    <p className="mb-1 font-semibold text-fg">{formatX(at[x], true)}</p>
                    {series.map((s) => (
                        <p key={s.key} className="flex items-center justify-between gap-4">
                            <span className="flex items-center gap-1.5 text-fg-muted">
                                <span className="size-2 rounded-full" style={{ background: s.color }} aria-hidden />
                                {s.label}
                            </span>
                            <span className="font-semibold text-fg tabular">{format(at[s.key] ?? 0)}</span>
                        </p>
                    ))}
                </div>
            )}
            <div className="sr-only">
                <table>
                    <caption>{caption}</caption>
                    <tbody>
                        {data.map((d, i) => (
                            <tr key={i}>
                                <th scope="row">{formatX(d[x], true)}</th>
                                {series.map((s) => (
                                    <td key={s.key}>
                                        {s.label}: {format(d[s.key] ?? 0)}
                                    </td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

/* ─── Donut ──────────────────────────────────────────────────────────────────────────────────── */

/** items: [{ id, label, value, color? }] — more than six fold into "Other". */
export function Donut({ items, format, centerLabel, otherLabel = "Other", size = 168, caption, onSelect }) {
    const reduce = useReducedMotion();
    const [hover, setHover] = useState(null);
    const rows = useMemo(() => {
        const sorted = items.filter((i) => i.value > 0);
        const top = sorted.slice(0, 5);
        const rest = sorted.slice(5).reduce((a, i) => a + i.value, 0);
        const list = rest > 0 ? [...top, { id: "__other", label: otherLabel, value: rest }] : top;
        return list.map((r, i) => ({ ...r, color: r.color ?? VIZ[i % VIZ.length] }));
    }, [items, otherLabel]);
    const totalV = rows.reduce((a, r) => a + r.value, 0);
    const stroke = 18;
    const r = (size - stroke) / 2;
    const C = 2 * Math.PI * r;
    const gap = rows.length > 1 ? 3 : 0;
    const offsets = rows.reduce((acc, row, i) => [...acc, (acc[i - 1] ?? 0) + (i ? (rows[i - 1].value / totalV) * C : 0)], []);
    const active = hover === null ? null : rows[hover];
    return (
        <div className="@container w-full">
        <div className="flex flex-col items-center gap-4 @md:flex-row @md:items-center">
            <div className="relative shrink-0" style={{ width: size, height: size }}>
                <svg width={size} height={size} className="-rotate-90" role="img" aria-label={caption}>
                    <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-2)" strokeWidth={stroke} />
                    {rows.map((row, i) => {
                        const len = Math.max((row.value / totalV) * C - gap, 0.5);
                        const el = (
                            <motion.circle
                                key={row.id}
                                cx={size / 2}
                                cy={size / 2}
                                r={r}
                                fill="none"
                                stroke={row.color}
                                strokeWidth={hover === i ? stroke + 5 : stroke}
                                strokeLinecap="butt"
                                strokeDashoffset={-offsets[i]}
                                initial={reduce ? false : { strokeDasharray: `0 ${C}` }}
                                animate={{ strokeDasharray: `${len} ${C - len}` }}
                                transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1], delay: 0.1 + i * 0.08 }}
                                onMouseEnter={() => setHover(i)}
                                onMouseLeave={() => setHover(null)}
                                className="cursor-pointer transition-[stroke-width] duration-200"
                            />
                        );
                        return el;
                    })}
                </svg>
                <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
                    <div className="max-w-[70%]">
                        <p className="truncate text-[11px] font-medium text-fg-muted">{active ? active.label : centerLabel}</p>
                        <p className="text-base font-bold text-fg tabular">{format(active ? active.value : totalV)}</p>
                        {active && <p className="text-[11px] text-fg-subtle tabular">{Math.round((active.value / totalV) * 100)}%</p>}
                    </div>
                </div>
            </div>
            <ul className="w-full min-w-0 flex-1 space-y-1.5 text-sm">
                {rows.map((row, i) => {
                    const Tag = onSelect && row.id !== "__other" ? "button" : "div";
                    return (
                        <li key={row.id}>
                            <Tag
                                {...(Tag === "button" ? { type: "button", onClick: () => onSelect(row) } : {})}
                                onMouseEnter={() => setHover(i)}
                                onMouseLeave={() => setHover(null)}
                                onFocus={() => setHover(i)}
                                onBlur={() => setHover(null)}
                                className={cn("flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left transition-colors", hover === i && "bg-surface-2")}
                            >
                                <span className="size-2.5 shrink-0 rounded-full" style={{ background: row.color }} aria-hidden />
                                <span className="min-w-0 flex-1 truncate text-fg-muted">{row.label}</span>
                                <span className="font-semibold text-fg tabular">{format(row.value)}</span>
                                <span className="w-10 text-right text-xs text-fg-subtle tabular">{Math.round((row.value / totalV) * 100)}%</span>
                            </Tag>
                        </li>
                    );
                })}
            </ul>
        </div>
        </div>
    );
}

/* ─── Segment bar ────────────────────────────────────────────────────────────────────────────── */

export function SegmentBar({ items, format }) {
    const reduce = useReducedMotion();
    const totalV = items.reduce((a, i) => a + i.value, 0);
    return (
        <div>
            <div className="flex h-3.5 gap-0.5 overflow-hidden rounded-full bg-surface-2">
                {totalV > 0 &&
                    items
                        .filter((i) => i.value > 0)
                        .map((i, n) => (
                            <motion.div
                                key={i.id}
                                className="h-full first:rounded-l-full last:rounded-r-full"
                                style={{ background: i.color }}
                                title={`${i.label}: ${format(i.value)}`}
                                initial={reduce ? false : { width: 0 }}
                                animate={{ width: `${(i.value / totalV) * 100}%` }}
                                transition={{ duration: 0.8, ease: "easeOut", delay: n * 0.08 }}
                            />
                        ))}
            </div>
            <ul className="mt-4 space-y-2 text-sm">
                {items.map((i) => (
                    <li key={i.id} className="flex items-center gap-2">
                        <span className="size-2.5 shrink-0 rounded-full" style={{ background: i.color }} aria-hidden />
                        <span className="min-w-0 flex-1 truncate text-fg-muted">{i.label}</span>
                        <span className="font-semibold text-fg tabular">{format(i.value)}</span>
                    </li>
                ))}
            </ul>
        </div>
    );
}
