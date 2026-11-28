import { useTranslation } from "react-i18next";
import { ArrowDownToLine, ArrowUpFromLine, Briefcase, HandCoins, RotateCcw, Scale, Send } from "lucide-react";
import { Badge } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { tx } from "../../i18n/tx.js";

/** Shared look and words for Safekeeping funds. */

export const TYPE = {
    DEPOSIT: { label: () => tx("Money received"), short: () => tx("Deposit"), icon: ArrowDownToLine, tone: "success", sign: 1 },
    WITHDRAWAL: { label: () => tx("Returned to owner"), short: () => tx("Withdrawal"), icon: ArrowUpFromLine, tone: "danger", sign: -1 },
    TRANSFER: { label: () => tx("Given to another person"), short: () => tx("Transfer"), icon: Send, tone: "purple", sign: -1 },
    BUSINESS_USE: { label: () => tx("Used by the business"), short: () => tx("Business use"), icon: Briefcase, tone: "warning", sign: 0 },
    BUSINESS_REPAY: { label: () => tx("Repaid by the business"), short: () => tx("Repayment"), icon: HandCoins, tone: "info", sign: 0 },
    ADJUSTMENT: { label: () => tx("Balance adjustment"), short: () => tx("Adjustment"), icon: Scale, tone: "neutral", sign: 0 },
    REVERSAL: { label: () => tx("Reversal"), short: () => tx("Reversal"), icon: RotateCcw, tone: "neutral", sign: 0 },
};

export const STATUS = {
    pending_authorization: { label: () => tx("Pending authorization"), tone: "warning" },
    pending_payment: { label: () => tx("Pending payment"), tone: "info" },
    completed: { label: () => tx("Completed"), tone: "success" },
    rejected: { label: () => tx("Rejected"), tone: "danger" },
    cancelled: { label: () => tx("Cancelled"), tone: "neutral" },
    reversed: { label: () => tx("Reversed"), tone: "neutral" },
};

export const AUTH_METHODS = ["in_person", "phone_call", "written", "message", "other"];
export const authLabel = (m) => ({ in_person: tx("In person"), phone_call: tx("Phone call"), written: tx("Written letter / signed note"), message: tx("Text / WhatsApp message"), other: tx("Other") })[m] ?? m;
export const METHODS = ["cash", "evc_plus", "edahab", "merchant", "somnet", "bank_transfer", "mobile_money", "other"];

export function useMethodLabel() {
    const { t } = useTranslation();
    return (m) => (m ? t(`sales.methods.${m}`, { defaultValue: m }) : "—");
}

export function StatusPill({ t: transaction, className }) {
    const s = STATUS[transaction.status] ?? { label: () => transaction.status, tone: "neutral" };
    // A business use that was partly repaid shows it.
    if (transaction.type === "BUSINESS_USE" && transaction.status === "completed" && transaction.outstanding > 0) {
        return <Badge tone={transaction.repaid > 0 ? "warning" : "danger"} className={className}>{transaction.repaid > 0 ? tx("Partly repaid") : tx("Not repaid")}</Badge>;
    }
    if (transaction.type === "BUSINESS_USE" && transaction.status === "completed") return <Badge tone="success" className={className}>{tx("Fully repaid")}</Badge>;
    return <Badge tone={s.tone} className={className}>{s.label()}</Badge>;
}

export function TypeIcon({ type, className }) {
    const T = TYPE[type] ?? TYPE.REVERSAL;
    const Icon = T.icon;
    return (
        <span className={cn(`tone-${T.tone}`, "grid size-9 shrink-0 place-items-center rounded-xl bg-[linear-gradient(135deg,var(--tone),var(--tone-2))] text-white shadow-[0_6px_14px_-8px_var(--tone-2)]", className)}>
            <Icon className="size-4" aria-hidden />
        </span>
    );
}

/** How a transaction changes what is owed (+/−) — for the activity list. */
export const owedChange = (t) => {
    if (t.type === "DEPOSIT") return t.amount;
    if (t.type === "WITHDRAWAL" || t.type === "TRANSFER") return -t.amount;
    if (t.type === "ADJUSTMENT") return t.direction === -1 ? -t.amount : t.amount;
    if (t.type === "REVERSAL" && t.balanceBefore && t.balanceAfter) return t.balanceAfter.owed - t.balanceBefore.owed;
    return 0;
};
