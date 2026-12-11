import { useId } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BarChart3, Calculator, FileStack, HandCoins, LayoutDashboard, Settings2, Users } from "lucide-react";
import { Badge, Tabs } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { invalidate } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { tx } from "../../i18n/tx.js";

/** Shared look and words for Partners & profit. */

export { PAYMENT_METHODS as METHODS, DEFAULT_METHOD } from "@shared/paymentMethods.js";
export { useMoney, newIdempotencyKey, isoDay } from "../products/shared.js";
export { downloadCsv } from "../sales/shared.js";

export const refreshPartnerships = () => invalidate("/partnerships");

const SO_MONTHS = ["Janaayo", "Febraayo", "Maarso", "Abriil", "May", "Juun", "Luulyo", "Agoosto", "Sebtembar", "Oktoobar", "Nofembar", "Desembar"];

/** "2026-11" → "November 2026" / "Nofembar 2026". */
export function useMonthLabel() {
    const { i18n } = useTranslation();
    const so = i18n.language?.startsWith("so");
    return (period, { short = false } = {}) => {
        if (!period) return "—";
        const [y, m] = period.split("-").map(Number);
        if (so) return `${short ? SO_MONTHS[m - 1].slice(0, 3) : SO_MONTHS[m - 1]} ${y}`;
        return new Intl.DateTimeFormat("en-US", { month: short ? "short" : "long", year: "numeric" }).format(new Date(y, m - 1, 1));
    };
}

export function useMethodLabel() {
    const { t } = useTranslation();
    return (m) => (m ? t(`sales.methods.${m}`, { defaultValue: m }) : "—");
}

export const thisPeriod = (offset = 0) => {
    const d = new Date();
    const x = new Date(d.getFullYear(), d.getMonth() + offset, 1);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`;
};

const STATUS = {
    // A partner's profit waits until an admin approves that it was taken.
    unpaid: { label: () => tx("Pending"), tone: "warning" },
    partial: { label: () => tx("Partly taken"), tone: "info" },
    paid: { label: () => tx("Taken"), tone: "success" },
    none: { label: () => tx("No profit"), tone: "neutral" },
};
export function PayStatus({ status, className }) {
    const s = STATUS[status] ?? STATUS.none;
    return (
        <Badge tone={s.tone} className={className}>
            {s.label()}
        </Badge>
    );
}

/** Tabs across the partnership pages. */
export function PartnershipTabs({ className }) {
    const { pathname } = useLocation();
    const navigate = useNavigate();
    const { can } = useAuth();
    const items = [
        { value: "/partnerships", label: tx("Dashboard"), icon: LayoutDashboard },
        { value: "/partnerships/partners", label: tx("Partners"), icon: Users },
        { value: "/partnerships/profit", label: tx("Monthly profit"), icon: Calculator },
        { value: "/partnerships/distributions", label: tx("Profit distribution"), icon: FileStack },
        { value: "/partnerships/payments", label: tx("Partner payments"), icon: HandCoins },
        { value: "/partnerships/reports", label: tx("Reports"), icon: BarChart3 },
        ...(can("partners:manage") ? [{ value: "/partnerships/settings", label: tx("Settings"), icon: Settings2 }] : []),
    ];
    const value = [...items].sort((a, b) => b.value.length - a.value.length).find((i) => pathname === i.value || pathname.startsWith(`${i.value}/`))?.value ?? "/partnerships";
    return <Tabs items={items} value={value} onChange={(v) => navigate(v)} idBase="partnerships" label={tx("Partners & profit")} variant="pill" className={cn("print:hidden", className)} />;
}

/* ─── Partner colours ─── each partner keeps one colour family (by their place in the partner list). */
export const PARTNER_TONES = ["tone-profit", "tone-gold", "tone-teal", "tone-purple", "tone-info", "tone-accent"];
export const partnerTone = (i) => PARTNER_TONES[((i % PARTNER_TONES.length) + PARTNER_TONES.length) % PARTNER_TONES.length];
const initials = (name = "") =>
    name
        .trim()
        .split(/s+/)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() ?? "")
        .join("") || "?";

/** A partner's initials in their colour. */
export function PartnerAvatar({ name, tone = "tone-profit", size = "md", className }) {
    return (
        <span className={cn(tone, "tone-tile grid shrink-0 place-items-center font-semibold", size === "lg" ? "size-14 rounded-2xl text-lg" : size === "sm" ? "size-7 rounded-lg text-[11px]" : "size-9 rounded-xl text-xs", className)} aria-hidden>
            {initials(name)}
        </span>
    );
}

/** Who owns what: one gradient segment per partner, `parts` = [{ id, name, share }] (share in %). */
export function ShareBar({ parts, className }) {
    return (
        <div className={cn("flex h-3 gap-0.5 overflow-hidden rounded-full bg-surface-2", className)}>
            {parts.map((p, i) => (
                <span key={p.id} title={`${p.name} · ${p.share}%`} className={cn(partnerTone(p.tone ?? i), "tech-bar h-full bg-[linear-gradient(90deg,var(--tone),var(--tone-2))] first:rounded-l-full last:rounded-r-full")} style={{ width: `${p.share}%`, animationDelay: `${i * 80}ms` }} />
            ))}
        </div>
    );
}

/** A ring split into each partner's share, with a slowly turning dashed track; children sit in the middle. */
export function ShareDonut({ parts, size = 168, stroke = 16, children, className }) {
    const gid = useId();
    const r = (size - stroke) / 2 - 8;
    const c = 2 * Math.PI * r;
    const gap = parts.length > 1 ? 3 : 0;
    const segments = parts.map((p, i) => ({ ...p, i, len: (p.share / 100) * c, start: parts.slice(0, i).reduce((sum, q) => sum + (q.share / 100) * c, 0) }));
    return (
        <div className={cn("relative grid shrink-0 place-items-center", className)} style={{ width: size, height: size }}>
            <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
                <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-2)" strokeWidth={stroke} />
                <circle className="tech-orbit" cx={size / 2} cy={size / 2} r={size / 2 - 2} fill="none" stroke="var(--line-strong)" strokeWidth="1" strokeDasharray="2 6" />
                {segments.map(({ i, len, start, ...p }) => (
                        <g key={p.id} className={partnerTone(p.tone ?? i)}>
                            <defs>
                                <linearGradient id={`${gid}-${i}`} x1="0" y1="0" x2="1" y2="1">
                                    <stop offset="0%" stopColor="var(--tone)" />
                                    <stop offset="100%" stopColor="var(--tone-2)" />
                                </linearGradient>
                            </defs>
                            <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={`url(#${gid}-${i})`} strokeWidth={stroke} strokeDasharray={`${Math.max(0, len - gap)} ${c}`} strokeDashoffset={-start} className="transition-[stroke-dasharray] duration-700 ease-out">
                                <title>{`${p.name} · ${p.share}%`}</title>
                            </circle>
                        </g>
                ))}
            </svg>
            <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
        </div>
    );
}

/** Labels for the audit trail. */
export const EVENT_LABEL = {
    "partner.created": () => tx("Partner added"),
    "partner.updated": () => tx("Partner details changed"),
    "partner.activated": () => tx("Partner activated"),
    "partner.deactivated": () => tx("Partner deactivated"),
    "partner.login": () => tx("Partner sign-in turned on"),
    "capital.increased": () => tx("Money added"),
    "capital.decreased": () => tx("Money taken out"),
    "shares.changed": () => tx("Shares changed"),
    "settings.changed": () => tx("Settings changed"),
    "distribution.finalized": () => tx("Month finalized"),
    "distribution.voided": () => tx("Distribution voided"),
    "payment.recorded": () => tx("Profit paid"),
    "payment.voided": () => tx("Payment voided"),
};
