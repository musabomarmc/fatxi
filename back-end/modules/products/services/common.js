import mongoose from "mongoose";
import { clientInfo } from "../../../utils/device.js";
import { Activity, Counter, ProductSettings, Warehouse } from "../models/inventory.model.js";

export const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

export const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Name snapshot stored on records, so history stays readable even if the account is renamed or deleted. */
export const displayName = (user) => `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || user.email || "Unknown";

/**
 * Run fn(session) in a multi-document transaction. withTransaction retries the whole callback on
 * transient errors (e.g. a write conflict with a concurrent stock operation), so fn must be safe
 * to re-run: it re-reads everything it depends on through the session.
 */
export async function inTransaction(fn) {
    const session = await mongoose.startSession();
    try {
        let result;
        await session.withTransaction(async () => {
            result = await fn(session);
        });
        return result;
    } finally {
        await session.endSession();
    }
}

/** The single warehouse used until multi-warehouse support is built. Created on first use. */
export async function defaultWarehouse() {
    return Warehouse.findOneAndUpdate(
        { code: "MAIN" },
        { $setOnInsert: { code: "MAIN", name: "Main warehouse", isDefault: true } },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
    ).lean();
}

export async function getSettings() {
    return ProductSettings.findOneAndUpdate({ _id: "settings" }, { $setOnInsert: { _id: "settings" } }, { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }).lean();
}

/** Make sure a counter exists outside any transaction (avoids upsert races inside one). */
export const ensureCounter = (name) => Counter.updateOne({ _id: name }, { $setOnInsert: { seq: 0 } }, { upsert: true });

export async function nextSequence(name, session) {
    const c = await Counter.findOneAndUpdate({ _id: name }, { $inc: { seq: 1 } }, { returnDocument: "after", upsert: true, session });
    return c.seq;
}

/**
 * Append an activity record. Identity ALWAYS comes from the authenticated request (req.user) and
 * is applied last, so nothing in `entry` can override who performed the action.
 */
export async function recordActivity(req, entry, { session } = {}) {
    const doc = { ...entry, actor: req.user._id, actorName: displayName(req.user), ip: clientInfo(req).ip ?? null };
    await Activity.create([doc], session ? { session } : {});
}
