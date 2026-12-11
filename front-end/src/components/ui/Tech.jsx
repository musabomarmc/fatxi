import { useId } from "react";
import { Banknote, Coins, Package, ShoppingBag, ShoppingCart, Sparkles, Tag } from "lucide-react";
import { cn } from "../../lib/utils.js";

/**
 * "Technology" motion graphics shared by heroes and boxes: a moving grid, drifting glows, a sweeping
 * beam and a flowing data line. Purely decorative (aria-hidden); colours follow the parent's
 * `tone-*` class; all motion stops under reduced motion (see index.css).
 */
export function TechBackdrop({ className, variant = "grid" }) {
    if (variant === "shop") return <ShopBackdrop className={className} />;
    if (variant === "finance") return <FinanceBackdrop className={className} />;
    if (variant === "partners") return <PartnersBackdrop className={className} />;
    return (
        <div className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)} aria-hidden>
            <div className="tech-grid absolute inset-0" />
            <div className="tech-orb absolute -top-16 -right-10 size-56 rounded-full bg-[var(--tone)] opacity-25" />
            <div className="tech-orb-slow absolute -bottom-20 left-1/4 size-48 rounded-full bg-[var(--tone-2)] opacity-20" />
            <div className="tech-scan absolute inset-y-0 left-0" />
            <svg className="absolute inset-x-0 bottom-0 h-16 w-full text-[var(--tone)] opacity-40" viewBox="0 0 400 60" preserveAspectRatio="none">
                <path className="tech-dash" d="M0 45 C 40 20, 80 55, 120 35 S 200 10, 240 30 S 320 55, 360 25 S 400 30, 400 30" fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
            </svg>
        </div>
    );
}

/** A ring that fills to `value` % with an orbiting dashed track; the label sits in the middle. */
export function ProgressRing({ value = 0, size = 128, stroke = 10, children, className }) {
    const gid = useId();
    const r = (size - stroke) / 2 - 6; // leaves room for the outer dashed track
    const c = 2 * Math.PI * r;
    const pct = Math.max(0, Math.min(100, value));
    return (
        <div className={cn("relative grid shrink-0 place-items-center", className)} style={{ width: size, height: size }}>
            <svg width={size} height={size} className="-rotate-90" aria-hidden>
                <defs>
                    <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
                        <stop offset="0%" stopColor="var(--tone)" />
                        <stop offset="100%" stopColor="var(--tone-2)" />
                    </linearGradient>
                </defs>
                <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-2)" strokeWidth={stroke} />
                <circle cx={size / 2} cy={size / 2} r={size / 2 - 1.5} fill="none" stroke="var(--tone)" strokeOpacity="0.35" strokeWidth="1" className="tech-dash" />
                <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={r}
                    fill="none"
                    stroke={`url(#${gid})`}
                    strokeWidth={stroke}
                    strokeLinecap="round"
                    strokeDasharray={c}
                    strokeDashoffset={c - (pct / 100) * c}
                    className="transition-[stroke-dashoffset] duration-1000 ease-out"
                />
            </svg>
            <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
        </div>
    );
}

const FLOATERS = [
    { Icon: ShoppingBag, left: "8%", size: 22, delay: "0s" },
    { Icon: Tag, left: "22%", size: 16, delay: "2.2s" },
    { Icon: Package, left: "38%", size: 20, delay: "4.1s" },
    { Icon: ShoppingCart, left: "55%", size: 24, delay: "1.2s" },
    { Icon: Sparkles, left: "68%", size: 14, delay: "3.3s" },
    { Icon: ShoppingBag, left: "82%", size: 18, delay: "5.2s" },
    { Icon: Tag, left: "93%", size: 14, delay: "0.8s" },
];

/** Customer-side motion: shopping icons drifting up, rings pulsing out of the corner, soft glows. */
function ShopBackdrop({ className }) {
    return (
        <div className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)} aria-hidden>
            <div className="tech-orb absolute -top-20 -left-10 size-56 rounded-full bg-[var(--tone)] opacity-20" />
            <div className="tech-orb-slow absolute -right-16 -bottom-24 size-64 rounded-full bg-[var(--tone-2)] opacity-20" />
            <div className="absolute top-1/2 right-10 size-40 -translate-y-1/2">
                {[0, 1.05, 2.1].map((d) => (
                    <span key={d} className="tech-ring absolute inset-0 rounded-full border-2 border-[var(--tone)]" style={{ animationDelay: `${d}s` }} />
                ))}
            </div>
            {FLOATERS.map(({ Icon, left, size, delay }, i) => (
                <span key={i} className="tech-float absolute bottom-0 text-[var(--tone-2)]" style={{ left, animationDelay: delay }}>
                    <Icon style={{ width: size, height: size }} />
                </span>
            ))}
        </div>
    );
}

const BARS = [38, 62, 45, 80, 56, 92, 70, 100, 64, 86, 58, 95];

/** Finance motion: a live-looking bar chart breathing along the bottom, a trend line drawing itself, coins drifting up. */
function FinanceBackdrop({ className }) {
    return (
        <div className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)} aria-hidden>
            <div className="tech-orb absolute -top-20 -right-10 size-60 rounded-full bg-[var(--tone)] opacity-20" />
            <div className="tech-orb-slow absolute -bottom-24 left-1/3 size-56 rounded-full bg-[var(--tone-2)] opacity-15" />
            <div className="absolute inset-x-0 bottom-0 flex h-24 items-end justify-end gap-1.5 px-4 opacity-30 sm:gap-2">
                {BARS.map((h, i) => (
                    <span key={i} className="tech-eq w-2.5 rounded-t-md bg-[linear-gradient(to_top,var(--tone-2),var(--tone))] sm:w-3.5" style={{ height: `${h}%`, animationDelay: `${(i % 6) * 0.22}s` }} />
                ))}
            </div>
            <svg className="absolute inset-x-0 bottom-6 h-24 w-full text-[var(--tone-2)] opacity-60" viewBox="0 0 400 80" preserveAspectRatio="none">
                <path className="tech-draw" pathLength="1" d="M0 70 L40 58 L80 62 L120 44 L160 50 L200 32 L240 38 L280 22 L320 28 L360 12 L400 6" fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
            </svg>
            {[
                { Icon: Coins, left: "80%", delay: "0s" },
                { Icon: Banknote, left: "88%", delay: "2.4s" },
                { Icon: Coins, left: "95%", delay: "4.6s" },
            ].map(({ Icon, left, delay }, i) => (
                <span key={i} className="tech-float absolute bottom-0 text-[var(--tone-2)]" style={{ left, animationDelay: delay }}>
                    <Icon className="size-5" />
                </span>
            ))}
        </div>
    );
}

/* Six partners around the shop, on an orbit of radius 72 in a 200 × 200 box. */
const NODES = Array.from({ length: 6 }, (_, i) => {
    const a = (i / 6) * Math.PI * 2 - Math.PI / 2;
    return { x: 100 + 72 * Math.cos(a), y: 100 + 72 * Math.sin(a), gold: i % 2 === 1, delay: `${(i * 0.53).toFixed(2)}s` };
});
const SPARKS = [
    { left: "6%", top: "22%", delay: "0s" },
    { left: "18%", top: "70%", delay: "0.8s" },
    { left: "31%", top: "38%", delay: "1.6s" },
    { left: "46%", top: "16%", delay: "0.4s" },
    { left: "52%", top: "78%", delay: "1.2s" },
    { left: "63%", top: "30%", delay: "2s" },
];

/**
 * Partners motion: the shop in the middle, partners on a slowly turning orbit, and profit packets
 * running out to each of them without pause; a growth line drawing along the bottom, gold sparks.
 * The network keeps its shape at any size (it sits in a square on the right).
 */
function PartnersBackdrop({ className }) {
    const gid = useId();
    return (
        <div className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)} aria-hidden>
            <div className="tech-grid absolute inset-0 opacity-60" />
            <div className="tech-orb absolute -top-24 right-0 size-72 rounded-full bg-[var(--tone)] opacity-25" />
            <div className="tech-orb-slow absolute -bottom-28 left-1/4 size-64 rounded-full bg-[var(--gold,var(--tone-2))] opacity-15" />
            <div className="tech-scan absolute inset-y-0 left-0" />
            <svg className="absolute inset-x-0 bottom-0 h-20 w-full opacity-50" viewBox="0 0 400 80" preserveAspectRatio="none">
                <defs>
                    <linearGradient id={`${gid}-area`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--tone)" stopOpacity="0.35" />
                        <stop offset="100%" stopColor="var(--tone)" stopOpacity="0" />
                    </linearGradient>
                </defs>
                <path d="M0 72 L50 64 L100 66 L150 52 L200 56 L250 40 L300 44 L350 26 L400 18 L400 80 L0 80 Z" fill={`url(#${gid}-area)`} />
                <path className="tech-draw" pathLength="1" d="M0 72 L50 64 L100 66 L150 52 L200 56 L250 40 L300 44 L350 26 L400 18" fill="none" stroke="var(--gold, var(--tone))" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
            </svg>
            {SPARKS.map((p, i) => (
                <span key={i} className="tech-twinkle absolute size-1 rounded-full bg-[var(--gold,var(--tone))] shadow-[0_0_8px_var(--gold,var(--tone))]" style={{ left: p.left, top: p.top, animationDelay: p.delay }} />
            ))}
            <div className="absolute top-1/2 -right-10 aspect-square h-[150%] max-h-[26rem] min-h-56 -translate-y-1/2 opacity-80 sm:right-2">
                {[0, 1.2, 2.4].map((d) => (
                    <span key={d} className="tech-ring absolute inset-[38%] rounded-full border border-[var(--tone)]" style={{ animationDelay: `${d}s` }} />
                ))}
                <svg viewBox="0 0 200 200" className="absolute inset-0 size-full">
                    <defs>
                        <radialGradient id={`${gid}-hub`}>
                            <stop offset="0%" stopColor="var(--tone)" />
                            <stop offset="100%" stopColor="var(--tone-2)" />
                        </radialGradient>
                    </defs>
                    <circle className="tech-orbit-rev" cx="100" cy="100" r="92" fill="none" stroke="var(--tone)" strokeOpacity="0.25" strokeDasharray="2 6" />
                    <g className="tech-orbit">
                        <circle cx="100" cy="100" r="72" fill="none" stroke="var(--tone)" strokeOpacity="0.22" />
                        {NODES.map((n, i) => (
                            <g key={i}>
                                <line x1="100" y1="100" x2={n.x} y2={n.y} stroke="var(--tone)" strokeOpacity="0.18" strokeWidth="1" />
                                <line className="tech-packet" pathLength="1" x1="100" y1="100" x2={n.x} y2={n.y} stroke={n.gold ? "var(--gold, var(--tone))" : "var(--tone)"} strokeWidth="2.4" strokeLinecap="round" style={{ animationDelay: n.delay }} />
                                <circle cx={n.x} cy={n.y} r="9" fill={n.gold ? "var(--gold, var(--tone))" : "var(--tone)"} fillOpacity="0.16" />
                                <circle className="tech-pulse" cx={n.x} cy={n.y} r="4.5" fill={n.gold ? "var(--gold, var(--tone))" : "var(--tone)"} style={{ animationDelay: n.delay }} />
                            </g>
                        ))}
                    </g>
                    <circle cx="100" cy="100" r="20" fill={`url(#${gid}-hub)`} fillOpacity="0.9" />
                    <circle className="tech-dash" cx="100" cy="100" r="27" fill="none" stroke="var(--tone)" strokeOpacity="0.5" />
                    <path d="M92 96 h16 l-2 12 h-12 Z M95 96 v-3 a5 5 0 0 1 10 0 v3" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
                </svg>
            </div>
        </div>
    );
}
