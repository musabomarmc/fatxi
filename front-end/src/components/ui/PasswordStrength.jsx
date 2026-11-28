import { motion } from "motion/react";
import { Check, X } from "lucide-react";
import { PASSWORD_RULES, SCORE_LABELS, passwordScore } from "../../lib/password.js";
import { cn } from "../../lib/utils.js";
import { tx } from "../../i18n/tx.js";

const COLORS = ["bg-line-strong", "bg-danger", "bg-warning", "bg-accent", "bg-success"];

/** Strength meter + live checklist that mirrors the server's password rules. */
export function PasswordStrength({ value, id }) {
    const score = passwordScore(value);
    return (
        <div id={id} className="space-y-2.5" aria-live="polite">
            <div className="flex items-center gap-3">
                <div className="grid flex-1 grid-cols-4 gap-1.5">
                    {[1, 2, 3, 4].map((i) => (
                        <div key={i} className="h-1.5 overflow-hidden rounded-full bg-surface-3">
                            <motion.div className={cn("h-full rounded-full", COLORS[score])} initial={false} animate={{ width: score >= i ? "100%" : "0%" }} transition={{ duration: 0.3 }} />
                        </div>
                    ))}
                </div>
                <span className="w-16 text-right text-xs font-medium text-fg-muted">{value ? SCORE_LABELS[score] : ""}</span>
            </div>
            <ul className="grid gap-1 sm:grid-cols-3">
                {PASSWORD_RULES.map((r) => {
                    const ok = r.test(value || "");
                    return (
                        <li key={r.id} className={cn("flex items-center gap-1.5 text-xs transition-colors", ok ? "text-success" : "text-fg-subtle")}>
                            {ok ? <Check className="size-3.5" aria-hidden /> : <X className="size-3.5" aria-hidden />}
                            <span>
                                {r.label}
                                <span className="sr-only">{ok ? tx(" (met)") : tx(" (not met)")}</span>
                            </span>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}
