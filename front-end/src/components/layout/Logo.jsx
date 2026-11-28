import { Link } from "react-router-dom";
import { APP } from "../../config/app.js";
import { cn } from "../../lib/utils.js";
import { tx } from "../../i18n/tx.js";

/**
 * Fatxi Store mark: the neon cart with a shopping bag and a leaf — cyan → royal blue → violet, glowing
 * like the logo artwork. Drawn in code so it stays sharp at any size.
 */
export function LogoMark({ className }) {
    return (
        <span
            className={cn(
                "relative grid size-9 shrink-0 place-items-center rounded-[11px] bg-[linear-gradient(135deg,var(--brand-cyan),var(--brand-blue)_55%,var(--brand-violet))] ring-1 ring-white/30 shadow-[0_0_18px_-2px_rgb(47_91_255/0.65),0_6px_16px_-6px_rgb(142_45_245/0.7)]",
                className
            )}
            aria-hidden
        >
            <svg viewBox="0 0 24 24" className="size-[62%]" fill="none" strokeLinecap="round" strokeLinejoin="round">
                <rect x="9.2" y="3.2" width="7" height="5.6" rx="1.1" fill="#8ff0ff" />
                <path d="M11 3.4a1.7 1.7 0 0 1 3.4 0" stroke="#8ff0ff" strokeWidth="1.3" />
                <circle cx="8" cy="21" r="1.3" fill="#fff" />
                <circle cx="19" cy="21" r="1.3" fill="#fff" />
                <path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12" stroke="#fff" strokeWidth="2.3" />
                <path d="M17.2 6.4c.3-2.4 2-3.9 4.9-4.1-.1 2.9-1.6 4.7-4.9 4.1Z" fill="#f0a8ff" />
            </svg>
        </span>
    );
}

/** "FATXI" + violet "STORE" pill, echoing the logo artwork. */
export function Wordmark({ className, tagline = false }) {
    return (
        <span className={cn("flex flex-col leading-none", className)}>
            <span className="wordmark text-[19px] font-extrabold tracking-tight italic">{tx("FATXI")}</span>
            <span className="mt-[3px] inline-flex w-fit items-center gap-1 rounded-full bg-[linear-gradient(90deg,var(--brand-violet),var(--brand-magenta))] px-[7px] py-px text-[8.5px] font-bold tracking-[0.32em] text-white shadow-[0_0_10px_-2px_rgb(211_60_240/0.7)] ring-1 ring-white/25">
                {tx("STORE")}
            </span>
            {tagline && <span className="mt-1 text-[10px] font-medium text-fg-subtle italic">{APP.tagline}</span>}
        </span>
    );
}

/** `artwork` shows the real logo on a white tile (navy sidebar); otherwise the mark + wordmark. */
export function Logo({ collapsed, className, to = "/", tagline = false, artwork = false }) {
    return (
        <Link to={to} className={cn("group/logo flex items-center gap-2.5 rounded-lg", className)} aria-label={tx("{{v0}} home", { v0: APP.name })} data-no-underline>
            {artwork && !collapsed ? (
                <LogoTile className="w-[150px] px-2 py-1 transition-transform duration-300 group-hover/logo:scale-[1.03]" />
            ) : (
                <>
                    <LogoMark className="transition-transform duration-300 group-hover/logo:scale-105 group-hover/logo:-rotate-3" />
                    {!collapsed && <Wordmark tagline={tagline} />}
                </>
            )}
        </Link>
    );
}

/** The full logo artwork (transparent, made for light surfaces). */
export function LogoArtwork({ className }) {
    return <img src={APP.logo} alt={`${APP.name} — ${APP.tagline}`} width={900} height={447} className={cn("h-auto w-full", className)} decoding="async" />;
}

/** The logo artwork on a white glowing tile — for dark / navy surfaces (sidebar, banners). */
export function LogoTile({ className, imgClassName }) {
    return (
        <span className={cn("block rounded-2xl bg-white/95 p-2 shadow-[0_0_22px_-4px_rgb(31_200_255/0.55),0_10px_24px_-12px_rgb(142_45_245/0.7)] ring-1 ring-white/70", className)}>
            <LogoArtwork className={imgClassName} />
        </span>
    );
}
