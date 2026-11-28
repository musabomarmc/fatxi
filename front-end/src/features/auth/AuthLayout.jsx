import { Suspense } from "react";
import { Link, Outlet } from "react-router-dom";
import { motion, useReducedMotion } from "motion/react";
import { Boxes, CalendarClock, ShieldCheck } from "lucide-react";
import { APP } from "../../config/app.js";
import { LogoArtwork, LogoMark } from "../../components/layout/Logo.jsx";
import { LanguageSelect } from "../../components/layout/LanguageSelect.jsx";
import { Spinner } from "../../components/ui/index.js";
import { tx, translated } from "../../i18n/tx.js";

const HIGHLIGHTS = translated([
    { icon: Boxes, title: "Every package size", text: "Pieces, boxes and cartons are converted automatically, with their own prices." },
    { icon: CalendarClock, title: "Batches & expiry", text: "Each delivery keeps its own expiry date. The soonest-expiring stock goes out first." },
    { icon: ShieldCheck, title: "Every action recorded", text: "Each employee gets exactly the permissions you choose. Every change is logged." },
], ["title", "text"]);

const EASE = [0.16, 1, 0.3, 1];

/**
 * Sign-in, sign-up and password reset: one floating card on a soft, slowly moving background.
 * Left: the logo and the form. Right (desktop): the forest-green brand side with a drifting
 * cloud edge. All looping motion stops when the device asks for reduced motion.
 */
export function AuthLayout() {
    const reduce = useReducedMotion();
    return (
        <div className="relative flex min-h-dvh flex-col overflow-hidden bg-canvas">
            <Backdrop reduce={reduce} />

            <header className="relative z-30 flex h-16 items-center justify-end px-5 sm:px-8">
                <LanguageSelect />
            </header>

            <main id="main" className="relative z-10 flex flex-1 items-start justify-center px-4 py-4 sm:items-center sm:py-8">
                <motion.div
                    initial={reduce ? false : { opacity: 0, y: 24, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    transition={{ duration: 0.7, ease: EASE }}
                    // The form side's colour, captured here so the cloud edge inside the green side can use it.
                    style={{ "--card-bg": "var(--surface)" }}
                    className="grid w-full max-w-[460px] overflow-hidden rounded-[28px] border border-line bg-surface shadow-[0_40px_90px_-30px_rgb(10_44_102/0.45)] lg:max-w-[1040px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
                >
                    <section className="relative flex flex-col px-6 py-8 sm:px-10 sm:py-10">
                        <span className="absolute inset-x-0 top-0 h-1 bg-[linear-gradient(90deg,var(--brand-cyan),var(--brand-blue),var(--brand-violet),var(--brand-magenta))] lg:hidden" aria-hidden />
                        <motion.div
                            initial={reduce ? false : { opacity: 0, y: -10 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.6, delay: 0.15, ease: EASE }}
                            className="mx-auto mb-7 w-full max-w-[250px] dark:rounded-2xl dark:bg-white dark:p-2"
                        >
                            <Link to="/sign-in" aria-label={tx("{{v0}} home", { v0: APP.name })} data-no-underline>
                                <LogoArtwork />
                            </Link>
                        </motion.div>
                        <div className="mx-auto w-full max-w-[380px]">
                            <Suspense
                                fallback={
                                    <div className="grid h-80 place-items-center">
                                        <Spinner />
                                    </div>
                                }
                            >
                                <Outlet />
                            </Suspense>
                        </div>
                    </section>

                    <BrandSide reduce={reduce} />
                </motion.div>
            </main>

            <footer className="relative z-10 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 px-5 py-6 text-xs text-fg-subtle">
                <span>
                    © {new Date().getFullYear()} {APP.legal.company}
                </span>
                <Link to="/privacy-policy" className="hover:text-fg">
                    {tx("Privacy")}
                </Link>
                <Link to="/terms-of-use" className="hover:text-fg">
                    {tx("Terms")}
                </Link>
            </footer>
        </div>
    );
}

/** Soft green and lime shapes drifting slowly behind the card. */
function Backdrop({ reduce }) {
    const blobs = [
        { className: "-top-40 -left-32 size-[520px] bg-(--brand-blue)/25", move: { x: [0, 60, 0], y: [0, 40, 0] }, duration: 18 },
        { className: "-right-40 top-1/4 size-[460px] bg-(--brand-lime)/25", move: { x: [0, -50, 0], y: [0, 60, 0] }, duration: 22 },
        { className: "-bottom-48 left-1/4 size-[560px] bg-(--brand-green)/20", move: { x: [0, 40, 0], y: [0, -40, 0] }, duration: 26 },
    ];
    return (
        <div className="pointer-events-none absolute inset-0" aria-hidden>
            {blobs.map((b, i) => (
                <motion.div
                    key={i}
                    className={`absolute rounded-full blur-3xl ${b.className}`}
                    animate={reduce ? undefined : b.move}
                    transition={{ duration: b.duration, repeat: Infinity, ease: "easeInOut" }}
                />
            ))}
            <div className="absolute inset-0 bg-[radial-gradient(rgb(22_103_217/0.08)_1px,transparent_1px)] [background-size:22px_22px]" />
        </div>
    );
}

/** The green half: drifting cloud edge, floating mark, message and highlights. */
function BrandSide({ reduce }) {
    return (
        <aside
            className="brand-panel relative hidden overflow-hidden bg-gradient-to-br from-(--brand-navy) via-(--brand-blue) to-(--brand-green) lg:flex lg:flex-col lg:justify-center lg:py-12 lg:pr-12 lg:pl-20"
            aria-label={`${APP.name} — ${APP.tagline}`}
        >
            <CloudEdge reduce={reduce} />

            {/* Soft lime glows, like light through the logo's leaves */}
            <motion.div
                className="pointer-events-none absolute -top-24 -right-24 size-80 rounded-full bg-sky-300/30 blur-3xl"
                animate={reduce ? undefined : { scale: [1, 1.15, 1], opacity: [0.7, 1, 0.7] }}
                transition={{ duration: 8, repeat: Infinity, ease: "easeInOut" }}
                aria-hidden
            />
            <motion.div
                className="pointer-events-none absolute -right-10 -bottom-28 size-80 rounded-full bg-(--brand-lime)/35 blur-3xl"
                animate={reduce ? undefined : { x: [0, 30, 0], opacity: [0.6, 1, 0.6] }}
                transition={{ duration: 10, repeat: Infinity, ease: "easeInOut" }}
                aria-hidden
            />

            <div className="relative">
                <motion.div
                    className="mb-8 inline-block"
                    initial={reduce ? false : { opacity: 0, scale: 0.6, rotate: -12 }}
                    animate={reduce ? { opacity: 1 } : { opacity: 1, scale: 1, rotate: 0, y: [0, -8, 0] }}
                    transition={{ opacity: { duration: 0.5, delay: 0.3 }, scale: { duration: 0.6, delay: 0.3, ease: EASE }, rotate: { duration: 0.6, delay: 0.3, ease: EASE }, y: { duration: 4, repeat: Infinity, ease: "easeInOut", delay: 1 } }}
                >
                    <LogoMark className="size-16 rounded-[20px] shadow-[0_18px_40px_-12px_rgb(0_0_0/0.5)]" />
                </motion.div>

                <motion.h2
                    className="text-3xl font-semibold tracking-tight text-fg xl:text-[34px]"
                    initial={reduce ? false : { opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.6, delay: 0.35, ease: EASE }}
                >
                    {tx("Run the store with")} <span className="text-(--brand-lime)">{tx("confidence")}</span>.
                </motion.h2>
                <motion.p className="mt-3 text-[15px] text-fg-muted" initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.6, delay: 0.5 }}>
                    {tx("Stock, prices and expiry dates, in one place.")}
                </motion.p>

                <ul className="mt-8 space-y-4">
                    {HIGHLIGHTS.map(({ icon: Icon, title, text }, i) => (
                        <motion.li
                            key={title}
                            className="flex gap-3 rounded-2xl p-2 -m-2 transition-colors hover:bg-white/5"
                            initial={reduce ? false : { opacity: 0, x: 24 }}
                            animate={{ opacity: 1, x: 0 }}
                            transition={{ duration: 0.5, delay: 0.6 + i * 0.12, ease: EASE }}
                        >
                            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-(--brand-lime)/15 text-(--brand-lime) ring-1 ring-(--brand-lime)/30">
                                <Icon className="size-[18px]" aria-hidden />
                            </span>
                            <span>
                                <span className="block text-sm font-semibold text-fg">{tx(title)}</span>
                                <span className="block text-sm text-fg-muted">{tx(text)}</span>
                            </span>
                        </motion.li>
                    ))}
                </ul>
            </div>
        </aside>
    );
}

/**
 * The white "clouds" biting into the green side, drifting slowly upwards. The pattern is drawn
 * twice so the loop is seamless.
 */
function CloudEdge({ reduce }) {
    const bumps = [
        [8, 20, 30],
        [-2, 70, 26],
        [10, 118, 34],
        [-4, 168, 24],
        [6, 210, 30],
        [-2, 258, 28],
        [12, 304, 32],
        [-4, 352, 26],
    ];
    const circles = (offset) => bumps.map(([cx, cy, r], i) => <circle key={`${offset}-${i}`} cx={cx} cy={cy + offset} r={r} />);
    return (
        <div className="pointer-events-none absolute inset-y-0 left-0 w-14 overflow-hidden" aria-hidden>
            <motion.svg
                className="absolute top-0 left-0 h-[200%] w-full"
                viewBox="0 0 48 800"
                preserveAspectRatio="none"
                fill="var(--card-bg)"
                animate={reduce ? undefined : { y: ["0%", "-50%"] }}
                transition={{ duration: 24, repeat: Infinity, ease: "linear" }}
            >
                <rect x="-10" y="0" width="20" height="800" />
                {circles(0)}
                {circles(400)}
            </motion.svg>
        </div>
    );
}

/**
 * Page heading for auth screens. `center` is for status screens (check your inbox, verified, broken
 * link): a large round icon and centered text. `tone="success"` colors the icon green for completion.
 */
export function AuthHeading({ title, subtitle, icon: Icon, center = false, tone = "accent" }) {
    const iconTone = tone === "success" ? "bg-success-soft text-success ring-success/20" : tone === "warning" ? "bg-warning-soft text-warning ring-warning/25" : "bg-accent-soft text-accent-ink ring-accent/20";
    if (center) {
        return (
            <div className="mb-7 text-center">
                {Icon && (
                    <span className={`relative mx-auto mb-5 grid size-16 place-items-center rounded-full ring-8 ${iconTone}`}>
                        <Icon className="size-7" aria-hidden />
                    </span>
                )}
                <h1 className="text-2xl font-semibold tracking-tight text-fg">{title}</h1>
                {subtitle && <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-fg-muted">{subtitle}</p>}
            </div>
        );
    }
    return (
        <div className="mb-7 text-center">
            {Icon && (
                <span className="mx-auto mb-4 grid size-11 place-items-center rounded-xl bg-accent-soft text-accent-ink">
                    <Icon className="size-5" aria-hidden />
                </span>
            )}
            <h1 className="text-2xl font-semibold tracking-tight text-fg">{title}</h1>
            {subtitle && <p className="mt-1.5 text-sm text-fg-muted">{subtitle}</p>}
        </div>
    );
}
