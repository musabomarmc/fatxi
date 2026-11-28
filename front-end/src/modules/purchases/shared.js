import { useTranslation } from "react-i18next";

/** Shared helpers for Suppliers & purchases. All money maths that matters happens on the server. */

export { useMoney, newIdempotencyKey, isoDay } from "../products/shared.js";
export { r2, presetRange, downloadCsv } from "../sales/shared.js";

export const PAYMENT_METHODS = ["cash", "evc_plus", "edahab", "merchant", "somnet", "bank_transfer", "mobile_money", "other"];
export const STATUS_TONE = { returned: "neutral", unpaid: "danger", partial: "warning", paid: "success", overdue: "danger", owed: "danger", advance: "accent", none: "neutral" };

/** Translation helper scoped to the purchases namespace (falls back to shared sales words). */
export function useT() {
    const { t } = useTranslation();
    return (key, opts) => t(`purchases.${key}`, opts);
}
