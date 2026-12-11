import { translated } from "../i18n/tx.js";

/** Display names for account roles and statuses (translated when read). One table for every screen. */
export const ROLE_LABELS = translated({ super_admin: "Super admin", admin: "Admin", employee: "Employee", customer: "Customer", partner: "Partner" });
export const STATUS_LABELS = translated({ active: "Active", suspended: "Suspended", disabled: "Disabled" });

export const roleLabel = (role) => ROLE_LABELS[role] ?? (role ? role[0].toUpperCase() + role.slice(1) : "");
export const statusLabel = (status) => STATUS_LABELS[status] ?? status;
