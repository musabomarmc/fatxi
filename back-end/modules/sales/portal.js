// @ts-check
/**
 * What a signed-in CUSTOMER may see and do on their own account. Set store-wide (Administration →
 * Customer permissions) with an optional override per customer. The effective list is stored on the
 * customer's user account as "portal:…" permissions, so every server check and menu item works the
 * same way as for employees.
 */
export const PORTAL_PERMISSIONS = [
    { id: "portal:balance", key: "balance", label: "See what they owe", description: "Debt and store credit", default: true },
    { id: "portal:invoices", key: "invoices", label: "See their invoices", description: "Open and past invoices", default: true },
    { id: "portal:payments", key: "payments", label: "See their payments", description: "Payment history and receipts", default: true },
    { id: "portal:statement", key: "statement", label: "See their statement", description: "Every charge and payment with the running balance", default: true },
    { id: "portal:upcoming", key: "upcoming", label: "See agreed payment dates", description: "Their next promised payment", default: true },
    { id: "portal:products", key: "products", label: "See products & prices", description: "Browse the product list with prices and availability", default: false },
    { id: "portal:orders", key: "orders", label: "Send order requests", description: "Put products in a cart and send a request; staff approve it into an invoice", default: false },
];
export const PORTAL_KEYS = PORTAL_PERMISSIONS.map((p) => p.key);
export const PORTAL_DEFAULTS = Object.fromEntries(PORTAL_PERMISSIONS.map((p) => [p.key, p.default]));
