import { useEffect, useId, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { cn } from "../../lib/utils.js";

/**
 * Small, dependency-free charts for business dashboards.
 *   <TrendChart>  lines (+ optional soft area) over days, with crosshair tooltip and arrow-key reading
 *   <BarList>     horizontal bars with labels and values, animated in
 * Colours come from --chart-1..3 (validated for colour-blind separation in light and dark).
 * Text always uses text tokens; a colour swatch beside it carries the identity.
 */

/** Width of an element, kept up to date. */
function useSize() {
    const ref = useRef(null);
    const [size, setSize] = useState({ width: 0, height: 0 });
    useEffect(() => {
        const el = ref.current;
        if (!el) return undefined;
        // Only a real change re-renders: a new object every time could loop (resize → render → resize).
        const ro = new ResizeObserver(([e]) => {
            const width = Math.round(e.contentRect.width);
            const height = Math.round(e.contentRect.height);
            setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    return [ref, size];
}

/** Smooth path through the points that never overshoots (monotone cubic, Fritsch–Carlson). */
function smoothPath(pts) {
    if (pts.length < 3) return pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
    const n = pts.length;
    const dx = [], dy = [], m = [];
    for (let i = 0; i < n - 1; i++) {
        dx.push(pts[i + 1][0] - pts[i][0]);
        dy.push(pts[i + 1][1] - pts[i][1]);
        m.push(dy[i] / dx[i]);
    }
    const t = [m[0]];
    for (let i = 1; i < n - 1; i++) t.push(m[i - 1] * m[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]));
    t.push(m[n - 2]);
    let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
    for (let i = 0; i < n - 1; i++) {
        const h = dx[i] / 3;
        d += `C${(pts[i][0] + h).toFixed(1)},${(pts[i][1] + h * t[i]).toFixed(1)} ${(pts[i + 1][0] - h).toFixed(1)},${(pts[i + 1][1] - h * t[i + 1]).toFixed(1)} ${pts[i + 1][0].toFixed(1)},${pts[i + 1][1].toFixed(1)}`;
    }
    return d;
}

/** A "nice" axis maximum and 4 gridline steps. */
function niceMax(v) {
    if (v <= 0) return 1;
    const exp = 10 ** Math.floor(Math.log10(v));
    const n = v / exp;
    const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 3 ? 3 : n <= 4 ? 4 : n <= 5 ? 5 : n <= 6 ? 6 : n <= 8 ? 8 : 10;
    return step * exp;
}
const compact = (v) => (Math.abs(v) >= 1_000_000 ? `${+(v / 1_000_000).toFixed(1)}M` : Math.abs(v) >= 1000 ? `${+(v / 1000).toFixed(1)}k` : `${+v.toFixed(0)}`);

export function ChartLegend({ series, values }) {
    return (
        <ul className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm">
            {series.map((s) => (
                <li key={s.key} className="flex items-center gap-2">
                    <span className="h-2.5 w-4 rounded-full" style={{ background: s.color }} aria-hidden />
                    <span className="text-fg-muted">{s.label}</span>
                    {values && <span className="font-semibold text-fg tabular">{values[s.key]}</span>}
                </li>
            ))}
        </ul>
    );
}

/**
 * @param {{ data: object[], x: string, series: { key: string, label: string, color: string, area?: boolean }[],
 *           format: (v:number)=>string, formatX: (x:string)=>string, height?: number, caption: string }} props
 */
export function TrendChart({ data, x, series, format, formatX, height: fixedHeight = 240, fill = false, caption }) {
    const [ref, size] = useSize();
    const width = size.width;
    // fill: take the height of the parent (which must give it one), at least 240px.
    const height = fill ? Math.max(size.height, 240) : fixedHeight;
    const reduce = useReducedMotion();
    const gradId = useId().replace(/:/g, "");
    const [hover, setHover] = useState(null);
    const pad = { top: 12, right: 12, bottom: 28, left: 44 };
    const w = Math.max(width - pad.left - pad.right, 10);
    const h = height - pad.top - pad.bottom;
    const max = useMemo(() => niceMax(Math.max(0, ...data.flatMap((d) => series.map((s) => d[s.key] ?? 0)))), [data, series]);
    const X = (i) => (data.length <= 1 ? w / 2 : (i / (data.length - 1)) * w);
    const Y = (v) => h - (Math.max(v, 0) / max) * h;
    const line = (key) => smoothPath(data.map((d, i) => [X(i), Y(d[key] ?? 0)]));
    const area = (key) => `${line(key)}L${X(data.length - 1).toFixed(1)},${h}L${X(0).toFixed(1)},${h}Z`;
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
    const labelIdx = data.length > 1 ? [0, Math.floor((data.length - 1) / 2), data.length - 1] : [0];
    const at = hover === null ? null : data[hover];

    const pick = (clientX, rect) => {
        const rel = clientX - rect.left - pad.left;
        const i = Math.round((rel / w) * (data.length - 1));
        setHover(Math.min(Math.max(i, 0), data.length - 1));
    };

    return (
        <div ref={ref} className={cn("relative w-full select-none", fill && "h-full min-h-60")}>
            {width > 0 && (
                <svg
                    width={width}
                    height={height}
                    role="img"
                    aria-label={caption}
                    tabIndex={0}
                    className={cn("block rounded-lg focus-visible:outline-2 focus-visible:outline-accent", fill && "absolute inset-0")}
                    onMouseMove={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())}
                    onMouseLeave={() => setHover(null)}
                    onTouchMove={(e) => pick(e.touches[0].clientX, e.currentTarget.getBoundingClientRect())}
                    onBlur={() => setHover(null)}
                    onKeyDown={(e) => {
                        if (e.key === "ArrowRight") setHover((v) => Math.min((v ?? -1) + 1, data.length - 1));
                        else if (e.key === "ArrowLeft") setHover((v) => Math.max((v ?? data.length) - 1, 0));
                        else return;
                        e.preventDefault();
                    }}
                >
                    <defs>
                        {series.filter((s) => s.area).map((s) => (
                            <linearGradient key={s.key} id={`${gradId}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor={s.color} stopOpacity="0.28" />
                                <stop offset="100%" stopColor={s.color} stopOpacity="0" />
                            </linearGradient>
                        ))}
                    </defs>
                    <g transform={`translate(${pad.left},${pad.top})`}>
                        {ticks.map((t) => (
                            <g key={t}>
                                <line x1={0} x2={w} y1={Y(t)} y2={Y(t)} stroke="var(--line)" strokeDasharray={t ? "3 4" : undefined} />
                                <text x={-8} y={Y(t)} dy="0.32em" textAnchor="end" className="fill-fg-subtle text-[11px] tabular">
                                    {compact(t)}
                                </text>
                            </g>
                        ))}
                        {labelIdx.map((i) => (
                            <text key={i} x={X(i)} y={h + 18} textAnchor={i === 0 ? "start" : i === data.length - 1 ? "end" : "middle"} className="fill-fg-subtle text-[11px]">
                                {formatX(data[i][x])}
                            </text>
                        ))}
                        {series.filter((s) => s.area).map((s) => (
                            <motion.path key={`a-${s.key}-${max}-${data.length}`} d={area(s.key)} fill={`url(#${gradId}-${s.key})`} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.9, delay: 0.3 }} />
                        ))}
                        {series.map((s, si) => (
                            <motion.path
                                key={`l-${s.key}-${max}-${data.length}`}
                                d={line(s.key)}
                                fill="none"
                                stroke={s.color}
                                strokeWidth={2}
                                strokeLinejoin="round"
                                strokeLinecap="round"
                                strokeDasharray={s.dashed ? "5 5" : undefined}
                                initial={reduce ? false : { pathLength: 0 }}
                                animate={{ pathLength: 1 }}
                                transition={{ duration: 1.1, ease: "easeInOut", delay: si * 0.15 }}
                            />
                        ))}
                        {at && (
                            <g>
                                <line x1={X(hover)} x2={X(hover)} y1={0} y2={h} stroke="var(--fg-subtle)" strokeWidth={1} />
                                {series.map((s) => (
                                    <circle key={s.key} cx={X(hover)} cy={Y(at[s.key] ?? 0)} r={4.5} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
                                ))}
                            </g>
                        )}
                    </g>
                </svg>
            )}
            {at && (
                <div
                    className="pointer-events-none absolute top-2 z-10 min-w-40 rounded-xl border border-line bg-elevated px-3 py-2 text-xs shadow-pop"
                    style={X(hover) + pad.left > width / 2 ? { right: width - (X(hover) + pad.left) + 12 } : { left: X(hover) + pad.left + 12 }}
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
            {/* Screen-reader table. Wrapped: a table ignores the 1px width of sr-only and would widen the page. */}
            <div className="sr-only">
                <table>
                    <caption>{caption}</caption>
                    <thead>
                        <tr>
                            <th scope="col">{x}</th>
                            {series.map((s) => (
                                <th key={s.key} scope="col">
                                    {s.label}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {data.map((d) => (
                            <tr key={d[x]}>
                                <th scope="row">{formatX(d[x], true)}</th>
                                {series.map((s) => (
                                    <td key={s.key}>{format(d[s.key] ?? 0)}</td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
                </div>
        </div>
    );
}

/**
 * Horizontal bars. items: [{ id, label, value, sub?, color?, onClick? }]. Bars grow in on mount.
 */
export function BarList({ items, format, color = "var(--chart-1)", empty }) {
    const reduce = useReducedMotion();
    const max = Math.max(0, ...items.map((i) => i.value)) || 1;
    if (!items.length) return empty ?? null;
    return (
        <ul className="space-y-3">
            {items.map((it, n) => {
                const Row = it.onClick ? "button" : "div";
                return (
                    <li key={it.id}>
                        <Row
                            {...(it.onClick ? { type: "button", onClick: it.onClick } : {})}
                            className={cn("group block w-full rounded-lg text-left", it.onClick && "focus-visible:outline-2 focus-visible:outline-accent")}
                            title={`${it.label}: ${format(it.value)}`}
                        >
                            <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                                <span className={cn("min-w-0 text-fg [overflow-wrap:anywhere]", it.onClick && "group-hover:text-accent-ink")}>
                                    {it.label}
                                    {it.sub && <span className="ml-1.5 inline-block text-xs text-fg-subtle">{it.sub}</span>}
                                </span>
                                <span className="shrink-0 font-semibold text-fg tabular">{format(it.value)}</span>
                            </div>
                            <div className="h-2 overflow-hidden rounded-full bg-surface-2">
                                <motion.div
                                    className="h-full rounded-full"
                                    style={{ background: it.color ?? color }}
                                    initial={reduce ? false : { width: 0 }}
                                    animate={{ width: `${Math.max((it.value / max) * 100, it.value > 0 ? 2 : 0)}%` }}
                                    transition={{ duration: 0.8, ease: "easeOut", delay: n * 0.06 }}
                                />
                            </div>
                        </Row>
                    </li>
                );
            })}
        </ul>
    );
}

/** A number that counts up to its value when it first appears. */
export function CountUp({ value, format = (v) => String(v), duration = 0.9 }) {
    const reduce = useReducedMotion();
    const [shown, setShown] = useState(reduce ? value : 0);
    const from = useRef(reduce ? value : 0);
    useEffect(() => {
        if (reduce || typeof value !== "number") return undefined;
        const start = performance.now();
        const a = from.current;
        let raf = 0;
        const tick = (now) => {
            const t = Math.min((now - start) / (duration * 1000), 1);
            const eased = 1 - (1 - t) ** 3;
            setShown(a + (value - a) * eased);
            if (t < 1) raf = requestAnimationFrame(tick);
            else from.current = value;
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [value, duration, reduce]);
    return <>{format(reduce || typeof value !== "number" ? value : shown)}</>;
}
