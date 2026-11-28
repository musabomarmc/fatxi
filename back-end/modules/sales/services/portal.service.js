import { badRequest, notFound } from "../../../utils/AppError.js";
import { audit } from "../../../services/audit.service.js";
import { User } from "../../../models/user.model.js";
import { inTransaction } from "../../products/services/common.js";
import { Customer, SalesSettings } from "../models.js";
import { PORTAL_DEFAULTS, PORTAL_KEYS, PORTAL_PERMISSIONS } from "../portal.js";
import { activity, recordActivity } from "./rules.service.js";

/**
 * Customer permissions: store-wide switches + per-customer overrides → the effective "portal:…"
 * permissions written on the customer's user account (so permission checks stay synchronous).
 */

export async function storePortal() {
    const s = await SalesSettings.findById("settings").lean();
    return { ...PORTAL_DEFAULTS, ...Object.fromEntries(Object.entries(s?.portal ?? {}).filter(([k, v]) => PORTAL_KEYS.includes(k) && typeof v === "boolean")) };
}

/** Effective switches for one customer (override, else store-wide). Ordering needs the product list. */
export function effectivePortal(customer, store) {
    const out = Object.fromEntries(PORTAL_KEYS.map((k) => [k, typeof customer?.portal?.[k] === "boolean" ? customer.portal[k] : store[k]]));
    if (out.orders) out.products = true;
    return out;
}

export const portalPermissions = (eff) => PORTAL_PERMISSIONS.filter((p) => eff[p.key]).map((p) => p.id);

/** Write the customer's effective permissions on their sign-in account (if they have one). */
export async function syncCustomerUser(customer, store = null) {
    if (!customer?.user) return;
    const s = store ?? (await storePortal());
    await User.updateOne({ _id: customer.user, role: "customer" }, { $set: { permissions: portalPermissions(effectivePortal(customer, s)) } });
}

async function syncAll(store) {
    const customers = await Customer.find({ user: { $ne: null } }).select("user portal").lean();
    for (const c of customers) await syncCustomerUser(c, store);
    return customers.length;
}

/** The admin page: store-wide switches and every customer who can sign in, with their overrides. */
export async function portalOverview() {
    const store = await storePortal();
    const customers = await Customer.find({ user: { $ne: null }, loginEnabled: true }).select("name phone email portal accountStatus").sort({ normalizedName: 1 }).limit(500).lean();
    return {
        permissions: PORTAL_PERMISSIONS.map(({ id, key, label, description }) => ({ id, key, label, description })),
        store,
        customers: customers.map((c) => ({
            id: String(c._id),
            name: c.name,
            phone: c.phone ?? "",
            email: c.email ?? "",
            accountStatus: c.accountStatus ?? "active",
            overrides: Object.fromEntries(PORTAL_KEYS.map((k) => [k, typeof c.portal?.[k] === "boolean" ? c.portal[k] : null])),
            effective: effectivePortal(c, store),
        })),
    };
}

export async function updateStorePortal(req, input) {
    const changes = Object.entries(input).filter(([k, v]) => PORTAL_KEYS.includes(k) && typeof v === "boolean");
    if (!changes.length) throw badRequest("Nothing was changed.");
    const before = await storePortal();
    await SalesSettings.updateOne({ _id: "settings" }, { $set: Object.fromEntries(changes.map(([k, v]) => [`portal.${k}`, v])) }, { upsert: true });
    const store = await storePortal();
    const synced = await syncAll(store);
    await audit(req, "customers.portal.store", { meta: { changes: changes.filter(([k, v]) => before[k] !== v).map(([k, v]) => ({ permission: k, from: before[k], to: v })), customers: synced } });
    return store;
}

/** One customer's overrides: true / false, or null to follow the store-wide setting. */
export async function setCustomerPortal(req, customerId, input) {
    const store = await storePortal();
    return inTransaction(async (session) => {
        const c = await Customer.findById(customerId).session(session);
        if (!c) throw notFound("Customer not found");
        const entries = [];
        for (const k of PORTAL_KEYS) {
            if (!(k in input)) continue;
            const v = input[k] === null ? null : Boolean(input[k]);
            const prev = typeof c.portal?.[k] === "boolean" ? c.portal[k] : null;
            if (prev === v) continue;
            c.set(`portal.${k}`, v);
            entries.push(activity(req, c._id, "portal.change", { field: `portal_${k}`, previousValue: prev, newValue: v }));
        }
        if (!entries.length) throw badRequest("Nothing was changed.");
        await c.save({ session });
        await recordActivity(entries, session);
        await syncCustomerUser(c.toObject(), store);
        await audit(req, "customers.portal.customer", { meta: { customer: String(c._id), changes: entries.map((e) => ({ permission: e.field, from: e.previousValue, to: e.newValue })) } });
        return c.toObject();
    });
}
