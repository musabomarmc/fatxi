import { useState } from "react";
import { ArrowDownToLine, ArrowUpFromLine, Banknote, CheckCircle2, CircleHelp, Info, Lightbulb, Lock, LockOpen, Smartphone, XCircle } from "lucide-react";
import { Button, Dialog } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { useMoney, useT } from "./shared.js";

/**
 * "How this page works" for the cash register: what the drawer is for, the three steps, a full worked
 * day with the numbers, what counts as drawer cash and what doesn't, and when to use it.
 * The example figures are an illustration written into the guide, not the store's data.
 */
export function CashGuideButton() {
    const t = useT();
    const [open, setOpen] = useState(false);
    return (
        <>
            <Button variant="secondary" leftIcon={CircleHelp} onClick={() => setOpen(true)}>
                {t("cashGuide.button")}
            </Button>
            <Dialog open={open} onClose={() => setOpen(false)} title={t("cashGuide.title")} description={t("cashGuide.intro")} size="xl" icon={Info} footer={<Button onClick={() => setOpen(false)}>{t("cashGuide.gotIt")}</Button>}>
                <CashGuide />
            </Dialog>
        </>
    );
}

/** A worked day: every line moves the cash that should be in the drawer. */
const DAY = [
    { key: "open", amount: 50, sign: 0 },
    { key: "sale1", amount: 120, sign: 1 },
    { key: "sale2", amount: 200, sign: 1 },
    { key: "evc", amount: 300, sign: null }, // not cash: does not touch the drawer
    { key: "debt", amount: 40, sign: 1 },
    { key: "deposit", amount: 25, sign: 1 },
    { key: "supplier", amount: 150, sign: -1 },
    { key: "fuel", amount: 20, sign: -1 },
    { key: "refund", amount: 15, sign: -1 },
    { key: "bank", amount: 100, sign: -1 },
];

/** Each line with the cash that should be in the drawer after it. */
const ROWS = DAY.reduce((acc, r) => {
    const before = acc.at(-1)?.after ?? 0;
    const after = r.key === "open" ? r.amount : r.sign ? before + r.sign * r.amount : before;
    return [...acc, { ...r, after }];
}, []);

function CashGuide() {
    const t = useT();
    const money = useMoney();
    const rows = ROWS;
    const expected = ROWS.at(-1).after; // 50 + 120 + 200 + 40 + 25 − 150 − 20 − 15 − 100 = 150
    const counted = 145;
    return (
        <div className="space-y-6 text-sm leading-relaxed">
            {/* Not an investment */}
            <div className="flex gap-3 rounded-2xl border border-info/30 bg-info-soft p-4">
                <Lightbulb className="mt-0.5 size-5 shrink-0 text-info" aria-hidden />
                <div>
                    <p className="font-semibold text-fg">{t("cashGuide.whatTitle")}</p>
                    <p className="text-fg-muted">{t("cashGuide.what")}</p>
                </div>
            </div>

            {/* Three steps */}
            <section>
                <h3 className="mb-3 font-semibold text-fg">{t("cashGuide.stepsTitle")}</h3>
                <ol className="grid gap-3 md:grid-cols-3">
                    {[
                        { icon: LockOpen, tone: "tone-accent", k: "step1" },
                        { icon: Banknote, tone: "tone-success", k: "step2" },
                        { icon: Lock, tone: "tone-purple", k: "step3" },
                    ].map(({ icon: Icon, tone, k }, i) => (
                        <li key={k} className={cn(tone, "relative rounded-2xl border border-line bg-surface p-4")}>
                            <span className="absolute top-3 right-3 text-xs font-bold text-fg-subtle">{i + 1}</span>
                            <span className="mb-2 grid size-9 place-items-center rounded-xl bg-[linear-gradient(135deg,var(--tone),var(--tone-2))] text-white">
                                <Icon className="size-4" aria-hidden />
                            </span>
                            <p className="font-semibold text-fg">{t(`cashGuide.${k}Title`)}</p>
                            <p className="mt-1 text-fg-muted">{t(`cashGuide.${k}`)}</p>
                            <p className="mt-2 rounded-lg bg-surface-2 px-2.5 py-1.5 text-xs text-fg-muted">
                                <span className="font-semibold text-fg">{t("cashGuide.example")}: </span>
                                {t(`cashGuide.${k}Example`, { a: money(50), b: money(150), c: money(145), d: money(5) })}
                            </p>
                        </li>
                    ))}
                </ol>
            </section>

            {/* Worked day */}
            <section>
                <h3 className="font-semibold text-fg">{t("cashGuide.dayTitle")}</h3>
                <p className="mb-3 text-fg-muted">{t("cashGuide.dayIntro")}</p>
                <div className="overflow-x-auto rounded-2xl border border-line">
                    <table className="w-full min-w-[34rem] text-sm">
                        <thead className="bg-surface-2 text-left text-[11px] tracking-wide text-fg-subtle uppercase">
                            <tr>
                                <th className="px-4 py-2 font-medium">{t("cashGuide.colWhat")}</th>
                                <th className="px-4 py-2 text-right font-medium">{t("cashGuide.colAmount")}</th>
                                <th className="px-4 py-2 text-right font-medium">{t("cashGuide.colDrawer")}</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                            {rows.map((r) => (
                                <tr key={r.key} className={cn(r.sign === null && "bg-surface-2/50")}>
                                    <td className="px-4 py-2 text-fg">
                                        <span className="flex items-center gap-2">
                                            {r.sign === 1 ? <ArrowDownToLine className="size-4 text-success" aria-hidden /> : r.sign === -1 ? <ArrowUpFromLine className="size-4 text-danger" aria-hidden /> : r.sign === null ? <Smartphone className="size-4 text-fg-subtle" aria-hidden /> : <LockOpen className="size-4 text-accent-ink" aria-hidden />}
                                            {t(`cashGuide.day.${r.key}`)}
                                        </span>
                                    </td>
                                    <td className={cn("px-4 py-2 text-right font-semibold tabular", r.sign === 1 ? "text-success" : r.sign === -1 ? "text-danger" : "text-fg-muted")}>
                                        {r.sign === 1 ? "+" : r.sign === -1 ? "−" : ""}
                                        {money(r.amount)}
                                    </td>
                                    <td className="px-4 py-2 text-right text-fg tabular">{r.sign === null ? <span className="text-xs text-fg-subtle">{t("cashGuide.noChange")}</span> : money(r.after)}</td>
                                </tr>
                            ))}
                        </tbody>
                        <tfoot className="border-t-2 border-line-strong bg-surface-2/60">
                            <tr>
                                <td className="px-4 py-2 font-semibold text-fg">{t("cashGuide.expected")}</td>
                                <td />
                                <td className="px-4 py-2 text-right font-bold text-fg tabular">{money(expected)}</td>
                            </tr>
                            <tr>
                                <td className="px-4 py-2 text-fg">{t("cashGuide.counted")}</td>
                                <td />
                                <td className="px-4 py-2 text-right font-semibold text-fg tabular">{money(counted)}</td>
                            </tr>
                            <tr>
                                <td className="px-4 py-2 font-semibold text-danger">{t("cashGuide.short")}</td>
                                <td />
                                <td className="px-4 py-2 text-right font-bold text-danger tabular">−{money(expected - counted)}</td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
                <ul className="mt-3 space-y-1.5 text-fg-muted">
                    <li>• {t("cashGuide.resultMatch", { a: money(150) })}</li>
                    <li>• {t("cashGuide.resultShort", { a: money(145), b: money(5) })}</li>
                    <li>• {t("cashGuide.resultOver", { a: money(160), b: money(10) })}</li>
                </ul>
            </section>

            {/* Counts / doesn't count */}
            <section className="grid gap-3 md:grid-cols-2">
                <div className="rounded-2xl border border-success/30 bg-success-soft/60 p-4">
                    <p className="mb-2 flex items-center gap-2 font-semibold text-fg">
                        <CheckCircle2 className="size-4 text-success" aria-hidden />
                        {t("cashGuide.countsTitle")}
                    </p>
                    <ul className="space-y-1 text-fg-muted">
                        {["c1", "c2", "c3", "c4", "c5", "c6"].map((k) => (
                            <li key={k}>• {t(`cashGuide.counts.${k}`)}</li>
                        ))}
                    </ul>
                </div>
                <div className="rounded-2xl border border-line bg-surface-2/60 p-4">
                    <p className="mb-2 flex items-center gap-2 font-semibold text-fg">
                        <XCircle className="size-4 text-fg-subtle" aria-hidden />
                        {t("cashGuide.notTitle")}
                    </p>
                    <ul className="space-y-1 text-fg-muted">
                        {["n1", "n2", "n3", "n4"].map((k) => (
                            <li key={k}>• {t(`cashGuide.not.${k}`)}</li>
                        ))}
                    </ul>
                </div>
            </section>

            {/* Manual entries + when to use */}
            <section className="grid gap-3 md:grid-cols-2">
                <div className="rounded-2xl border border-line p-4">
                    <p className="mb-2 font-semibold text-fg">{t("cashGuide.manualTitle")}</p>
                    <ul className="space-y-1 text-fg-muted">
                        {["m1", "m2", "m3", "m4"].map((k) => (
                            <li key={k}>• {t(`cashGuide.manual.${k}`)}</li>
                        ))}
                    </ul>
                </div>
                <div className="rounded-2xl border border-line p-4">
                    <p className="mb-2 font-semibold text-fg">{t("cashGuide.whenTitle")}</p>
                    <ul className="space-y-1 text-fg-muted">
                        {["w1", "w2", "w3", "w4"].map((k) => (
                            <li key={k}>• {t(`cashGuide.when.${k}`)}</li>
                        ))}
                    </ul>
                </div>
            </section>
        </div>
    );
}
