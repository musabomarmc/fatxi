import { useTranslation } from "react-i18next";
import { useApiQuery } from "../../hooks/index.js";

/** Shared helpers for Sales & Customers. All money maths that matters happens on the server. */

export { useMoney, newIdempotencyKey, isoDay } from "../products/shared.js";

export const STATUS_TONE = { pending: "warning", cancelled: "neutral", unpaid: "danger", partial: "warning", paid: "success", returned: "neutral", overdue: "danger", debt: "danger", credit: "purple", none: "neutral" };

export function useSalesSettings() {
    const { data } = useApiQuery("/sales/settings", { staleMs: 5 * 60_000 });
    return data ?? { defaultDueDays: 30, paymentMethods: ["cash", "evc_plus", "edahab", "merchant", "somnet", "bank_transfer", "mobile_money", "other"] };
}

/** Translation helper scoped to the sales namespace. */
export function useT() {
    const { t } = useTranslation();
    return (key, opts) => t(`sales.${key}`, opts);
}

/** Round to cents to avoid floating noise in client-side previews. */
export const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Date range presets for reports. */
export function presetRange(preset) {
    const d = new Date();
    const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
    if (preset === "today") return { from: iso(d), to: iso(d) };
    if (preset === "week") {
        const s = new Date(d);
        s.setDate(d.getDate() - ((d.getDay() + 6) % 7));
        return { from: iso(s), to: iso(d) };
    }
    if (preset === "month") return { from: iso(new Date(d.getFullYear(), d.getMonth(), 1)), to: iso(d) };
    return { from: "", to: "" };
}

/** Download rows as a CSV file (Excel-friendly UTF-8 with BOM). */
export function downloadCsv(filename, header, rows) {
    const esc = (v) => {
        const s = v === null || v === undefined ? "" : String(v);
        return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = "﻿" + [header, ...rows].map((r) => r.map(esc).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
