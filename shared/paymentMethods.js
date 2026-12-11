/**
 * How money moves, for the API and the web app. Retired methods can't be chosen any more, but
 * records made with them stay valid and keep their label (`methods.*` in the translations).
 */
export const PAYMENT_METHODS = ["evc_plus", "edahab", "merchant", "somnet", "bank_transfer", "other"];
export const RETIRED_METHODS = ["cash", "mobile_money"];
export const ALL_METHODS = [...PAYMENT_METHODS, ...RETIRED_METHODS];
export const DEFAULT_METHOD = "evc_plus";
