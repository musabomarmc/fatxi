import { useTranslation } from "react-i18next";

export { useMoney, newIdempotencyKey, isoDay } from "../products/shared.js";
export { presetRange, downloadCsv } from "../sales/shared.js";

export { PAYMENT_METHODS as METHODS } from "@shared/paymentMethods.js";

/** Translation helper scoped to the expenses namespace. */
export function useT() {
    const { t } = useTranslation();
    return (key, opts) => t(`expenses.${key}`, opts);
}
