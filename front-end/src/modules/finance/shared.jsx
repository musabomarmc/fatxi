import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Download } from "lucide-react";
import { Badge, Button, Input, Segmented, Table } from "../../components/ui/index.js";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { invalidate } from "../../hooks/index.js";
import { cn } from "../../lib/utils.js";
import { tx } from "../../i18n/tx.js";
import { FINANCE_CATEGORIES, FINANCE_CATEGORY } from "@shared/financeCategories.js";

import { useMoney } from "../products/shared.js";

export { useMoney };
export { newIdempotencyKey } from "../products/shared.js";
export { downloadCsv } from "../sales/shared.js";
export { FINANCE_CATEGORIES, FINANCE_CATEGORY };
export { PAYMENT_METHODS as ACCOUNTS } from "@shared/paymentMethods.js";

export const refreshFinance = () => ["/finance", "/partnerships"].forEach(invalidate);

/** An account is a payment method: "EVC Plus", "Bank transfer"… */
export function useAccountLabel() {
    const { t } = useTranslation();
    return (a) => (a ? t(`sales.methods.${a}`, { defaultValue: a }) : "—");
}

/** What kind of movement a line is. Finance categories use their own label. */
const TYPE_LABEL = {
    sale_receipt: () => tx("Paid at sale"),
    customer_payment: () => tx("Customer payment"),
    customer_deposit: () => tx("Customer advance (wallet)"),
    sale_refund: () => tx("Refund on a return"),
    wallet_refund: () => tx("Wallet money given back"),
    purchase_payment: () => tx("Paid with a purchase"),
    supplier_payment: () => tx("Supplier payment"),
    purchase_refund: () => tx("Refund from a supplier (return)"),
    expense: () => tx("Expense"),
    partner_profit: () => tx("Partner took profit"),
    safekeeping_deposit: () => tx("Safekeeping deposit"),
    safekeeping_withdrawal: () => tx("Safekeeping withdrawal"),
    safekeeping_transfer: () => tx("Safekeeping transfer"),
};
export const typeLabel = (type) => TYPE_LABEL[type]?.() ?? (FINANCE_CATEGORY[type] ? tx(FINANCE_CATEGORY[type].label) : type);
export const TYPE_IDS = [...Object.keys(TYPE_LABEL), ...FINANCE_CATEGORIES.map((c) => c.id)];

const CLASS_LABEL = {
    receipt: () => tx("Customer money"),
    liability: () => tx("Owed back (liability)"),
    settlement: () => tx("Refund"),
    payable: () => tx("Paying suppliers"),
    expense: () => tx("Expense"),
    equity: () => tx("Capital / owners"),
    income: () => tx("Other income"),
    asset: () => tx("Owed to the business"),
    opening: () => tx("Opening balance"),
    transfer: () => tx("Transfer"),
};
export const classLabel = (c) => CLASS_LABEL[c]?.() ?? c;

/** The original record behind a line, in the module that owns it. */
export function documentLink(line) {
    const d = line.document ?? {};
    switch (d.kind) {
        case "receipt":
            return `/payments/${d.id}`;
        case "invoice":
            return d.id ? `/sales/${d.id}` : null;
        case "customer":
            return d.id ? `/customers/${d.id}` : null;
        case "supplier_payment":
            return `/supplier-payments/${d.id}`;
        case "purchase":
            return d.id ? `/purchases/${d.id}` : null;
        case "expense":
            return `/expenses?search=${encodeURIComponent(d.number ?? "")}`;
        case "partner_payment":
            return `/partnerships/payments/${d.id}`;
        case "safekeeping_owner":
            return d.id ? `/safekeeping/owners/${d.id}` : null;
        case "finance":
            return `/finance/tx/finance/${d.id}`;
        default:
            return null;
    }
}
export const detailLink = (line) => `/finance/tx/${line.source}/${line.id}`;

/* ─── Periods ─────────────────────────────────────────────────────────────────────────────────── */

const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
export function periodOf(preset) {
    const d = new Date();
    const day = (offset) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset);
    switch (preset) {
        case "today":
            return { from: iso(d), to: iso(d) };
        case "yesterday":
            return { from: iso(day(-1)), to: iso(day(-1)) };
        case "week":
            return { from: iso(day(-((d.getDay() + 6) % 7))), to: iso(d) };
        case "month":
            return { from: iso(new Date(d.getFullYear(), d.getMonth(), 1)), to: iso(d) };
        case "lastMonth":
            return { from: iso(new Date(d.getFullYear(), d.getMonth() - 1, 1)), to: iso(new Date(d.getFullYear(), d.getMonth(), 0)) };
        case "year":
            return { from: iso(new Date(d.getFullYear(), 0, 1)), to: iso(d) };
        case "lastYear":
            return { from: iso(new Date(d.getFullYear() - 1, 0, 1)), to: iso(new Date(d.getFullYear() - 1, 11, 31)) };
        default:
            return { from: "", to: "" };
    }
}
const PRESETS = () => [
    { value: "today", label: tx("Today") },
    { value: "yesterday", label: tx("Yesterday") },
    { value: "week", label: tx("This week") },
    { value: "month", label: tx("This month") },
    { value: "lastMonth", label: tx("Last month") },
    { value: "year", label: tx("This year") },
    { value: "lastYear", label: tx("Last year") },
    { value: "all", label: tx("All time") },
    { value: "custom", label: tx("Custom") },
];

/** The period lives in the address (?period=month or ?from=…&to=…), so every link keeps it. */
export function usePeriod(defaultPreset = "month") {
    const [params, setParams] = useSearchParams();
    const preset = params.get("period") ?? (params.get("from") || params.get("to") ? "custom" : defaultPreset);
    const range = preset === "custom" ? { from: params.get("from") ?? "", to: params.get("to") ?? "" } : periodOf(preset);
    const update = (patch) =>
        setParams(
            (p) => {
                const next = new URLSearchParams(p);
                for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k);
                next.delete("page");
                return next;
            },
            { replace: true }
        );
    const setPreset = (v) => (v === "custom" ? update({ period: "custom", from: range.from, to: range.to }) : update({ period: v, from: "", to: "" }));
    const setRange = (from, to) => update({ period: "custom", from, to });
    const query = { from: range.from || undefined, to: range.to || undefined };
    const link = (to, extra = {}) => {
        const q = new URLSearchParams({ ...(preset === "custom" ? { from: range.from, to: range.to } : { period: preset }), ...extra });
        for (const [k, v] of [...q]) if (!v) q.delete(k);
        return `${to}${to.includes("?") ? "&" : "?"}${q}`;
    };
    return { preset, ...range, query, setPreset, setRange, link };
}

export function PeriodBar({ period, className }) {
    const fmt = useFormat();
    return (
        <div className={cn("flex flex-wrap items-center gap-2 print:hidden", className)}>
            <Segmented size="sm" label={tx("Period")} value={period.preset} onChange={period.setPreset} options={PRESETS()} />
            {period.preset === "custom" && (
                <div className="flex flex-wrap items-center gap-2">
                    <Input type="date" value={period.from} max={period.to || undefined} onChange={(e) => period.setRange(e.target.value, period.to)} className="h-9 w-40!" aria-label={tx("From")} />
                    <span className="text-fg-subtle">→</span>
                    <Input type="date" value={period.to} min={period.from || undefined} onChange={(e) => period.setRange(period.from, e.target.value)} className="h-9 w-40!" aria-label={tx("To")} />
                </div>
            )}
            {period.preset !== "custom" && period.from && <span className="text-xs text-fg-muted">{period.from === period.to ? fmt.date(period.from) : `${fmt.date(period.from)} – ${fmt.date(period.to)}`}</span>}
        </div>
    );
}

/* ─── Tables of lines ─────────────────────────────────────────────────────────────────────────── */

/** Lines with Money In / Money Out (and the balance they left); each opens its full statement. */
export function LinesTable({ rows, balance = false, value = false, empty, compact = false }) {
    const money = useMoney();
    const fmt = useFormat();
    const account = useAccountLabel();
    const navigate = useNavigate();
    return (
        <Table
            rows={rows}
            rowKey="key"
            onRowClick={(r) => navigate(detailLink(r))}
            empty={empty ?? tx("No transactions in this period")}
            columns={[
                { key: "at", header: tx("Date"), render: (r) => <span className="whitespace-nowrap text-xs">{fmt.dateTime(r.at)}</span> },
                {
                    key: "number",
                    header: tx("Transaction"),
                    render: (r) => (
                        <div className="min-w-0">
                            <p className="flex flex-wrap items-center gap-1.5 font-mono text-xs font-semibold text-fg">
                                {r.number}
                                {r.reversal && <Badge tone="neutral">{tx("Reversal")}</Badge>}
                            </p>
                            <p className="text-xs text-fg-muted">{typeLabel(r.type)}</p>
                        </div>
                    ),
                },
                {
                    key: "desc",
                    header: tx("Description"),
                    hideBelow: compact ? "lg" : "md",
                    render: (r) => (
                        <div className="max-w-xs min-w-0">
                            {r.party?.name && <p className="truncate text-sm text-fg">{r.party.name}</p>}
                            <p className="truncate text-xs text-fg-muted">{[r.description, r.reference && `${tx("Ref.")} ${r.reference}`].filter(Boolean).join(" · ") || "—"}</p>
                        </div>
                    ),
                },
                { key: "account", header: tx("Account"), hideBelow: "sm", render: (r) => <span className="text-xs whitespace-nowrap">{account(r.account)}{r.counterAccount && <span className="text-fg-subtle"> ⇄ {account(r.counterAccount)}</span>}</span> },
                ...(value
                    ? [{ key: "value", header: tx("Amount"), className: "text-right font-semibold tabular", render: (r) => <span className={r.value < 0 ? "text-danger" : ""}>{money(r.value)}</span> }]
                    : [
                          { key: "in", header: tx("Money in"), className: "text-right tabular", render: (r) => (r.moneyIn ? <span className="font-semibold text-success">{money(r.moneyIn)}</span> : <span className="text-fg-subtle">—</span>) },
                          { key: "out", header: tx("Money out"), className: "text-right tabular", render: (r) => (r.moneyOut ? <span className="font-semibold text-danger">{money(r.moneyOut)}</span> : <span className="text-fg-subtle">—</span>) },
                      ]),
                ...(balance ? [{ key: "balance", header: tx("Balance"), className: "text-right font-semibold tabular", render: (r) => (r.balance === null || r.balance === undefined ? "—" : money(r.balance)) }] : []),
                { key: "by", header: tx("Recorded by"), hideBelow: "lg", render: (r) => <span className="text-xs text-fg-muted">{r.recordedBy || "—"}</span> },
            ]}
        />
    );
}

/** Lines as a CSV file (opens in Excel). */
export function exportLines(filename, rows, { balance = false, value = false, accountLabel = (a) => a } = {}) {
    const header = ["Date", "Transaction", "Type", "Party", "Description", "Reference", "Account", ...(value ? ["Amount"] : ["Money in", "Money out"]), ...(balance ? ["Balance"] : []), "Recorded by", "Document"];
    return [header, rows.map((r) => [new Date(r.at).toISOString().replace("T", " ").slice(0, 16), r.number, typeLabel(r.type), r.party?.name ?? "", r.description ?? "", r.reference ?? "", accountLabel(r.account) + (r.counterAccount ? ` → ${accountLabel(r.counterAccount)}` : ""), ...(value ? [r.value] : [r.moneyIn || "", r.moneyOut || ""]), ...(balance ? [r.balance ?? ""] : []), r.recordedBy ?? "", r.document?.number ?? ""])];
}

export function ExportButton({ onClick, label }) {
    return (
        <Button size="sm" variant="secondary" leftIcon={Download} onClick={onClick} className="print:hidden">
            {label ?? tx("Excel (CSV)")}
        </Button>
    );
}

