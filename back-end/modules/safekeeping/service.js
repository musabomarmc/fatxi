import mongoose from "mongoose";
import { can, SUPER_ADMIN_ROLE } from "../../config/permissions.js";
import { audit } from "../../services/audit.service.js";
import { AppError, badRequest, conflict, forbidden, notFound } from "../../utils/AppError.js";
import { priceFromMinor, priceToMinor } from "../products/lib/money.js";
import { cleanName, normalizeName } from "../products/lib/names.js";
import { displayName, ensureCounter, inTransaction, nextSequence } from "../products/services/common.js";
import { SafekeepingEvent, SafekeepingLedger, SafekeepingOwner, SafekeepingSettings, SafekeepingTransaction } from "./models.js";

/**
 * Safekeeping funds: money owners leave with the business.
 *
 * Lifecycle of a transaction:  requested → [pending_authorization → approved] → [pending_payment] → completed
 *                                                                         ↘ rejected / cancelled
 *                              completed → reversed (by a separate REVERSAL transaction; the original stays)
 * Money moves ONLY at completion, inside one database transaction that (1) changes the owner's cached
 * balances with a guarded atomic update — so two withdrawals can never overdraw — (2) writes balanced
 * double-entry ledger rows and (3) records the event. Pending transactions never touch balances.
 *
 * Accounting (per owner):
 *   DEPOSIT         Dr HELD (cash/bank)          Cr LIABILITY
 *   WITHDRAWAL      Dr LIABILITY                 Cr HELD
 *   TRANSFER        Dr LIABILITY                 Cr HELD            (paid to someone else on the owner's instruction)
 *   BUSINESS_USE    Dr BUSINESS_USE (receivable) Cr HELD            (what is owed does NOT change)
 *   BUSINESS_REPAY  Dr HELD                      Cr BUSINESS_USE
 *   ADJUSTMENT ±    Dr HELD / Cr LIABILITY  (or the reverse) — authorized corrections only
 *   REVERSAL        the original's entries, mirrored
 */

const m = (v) => priceFromMinor(v ?? 0);
const oid = (v) => new mongoose.Types.ObjectId(String(v));
const snap = (o) => ({ owed: o.owed, used: o.used, held: o.owed - o.used });
const money = (b) => (b ? { owed: m(b.owed), used: m(b.used), held: m(b.held) } : null);
const MONEY_OUT = ["WITHDRAWAL", "TRANSFER"];
const NEEDS_LARGE_CHECK = ["WITHDRAWAL", "TRANSFER", "BUSINESS_USE", "ADJUSTMENT"];
const TYPE_PERMISSION = { DEPOSIT: "safekeeping:deposit", WITHDRAWAL: "safekeeping:withdraw", TRANSFER: "safekeeping:transfer", BUSINESS_USE: "safekeeping:use", BUSINESS_REPAY: "safekeeping:repay", ADJUSTMENT: "safekeeping:approve" };

export const toMinor = (v, field = "amount") => {
    const n = priceToMinor(v);
    if (!Number.isSafeInteger(n) || n <= 0) throw badRequest("Enter an amount greater than 0", { fields: { [field]: "Must be more than 0" } });
    return n;
};

/* ─── Serializers ────────────────────────────────────────────────────────────────────────────── */

export const toOwner = (o) => ({
    id: String(o._id),
    name: o.name,
    phone: o.phone ?? "",
    idNumber: o.idNumber ?? "",
    address: o.address ?? "",
    notes: o.notes ?? "",
    isArchived: Boolean(o.isArchived),
    createdAt: o.createdAt,
    createdBy: { name: o.createdByName },
    owed: m(o.owed),
    used: m(o.used),
    held: m((o.owed ?? 0) - (o.used ?? 0)),
    totals: Object.fromEntries(Object.entries(o.totals ?? {}).map(([k, v]) => [k, m(v)])),
    lastActivityAt: o.lastActivityAt ?? null,
});

export const toTx = (t) => ({
    id: String(t._id),
    reference: t.reference,
    owner: { id: String(t.owner), name: t.ownerName, phone: t.ownerPhone ?? "" },
    type: t.type,
    direction: t.direction ?? 1,
    amount: m(t.amount),
    method: t.method ?? null,
    status: t.status,
    depositorName: t.depositorName ?? "",
    recipient: t.recipient?.name ? { name: t.recipient.name, phone: t.recipient.phone ?? "", idNumber: t.recipient.idNumber ?? "" } : null,
    recipientConfirmed: t.recipientConfirmed?.at ? { at: t.recipientConfirmed.at, by: t.recipientConfirmed.byName, note: t.recipientConfirmed.note ?? "" } : null,
    authorization: t.authorization?.method ? { method: t.authorization.method, givenAt: t.authorization.givenAt ?? null, reference: t.authorization.reference ?? "", note: t.authorization.note ?? "" } : null,
    reason: t.reason ?? "",
    externalReference: t.externalReference ?? "",
    expectedRepaymentDate: t.expectedRepaymentDate ?? null,
    outstanding: m(t.outstanding),
    repaid: t.type === "BUSINESS_USE" && t.status === "completed" ? m(t.amount - (t.outstanding ?? 0)) : 0,
    allocations: (t.allocations ?? []).map((a) => ({ transaction: String(a.transaction), reference: a.reference, amount: m(a.amount) })),
    requiredApproval: t.requiredApproval ?? "none",
    approvals: (t.approvals ?? []).map((a) => ({ by: a.byName, role: a.role, at: a.at, note: a.note ?? "" })),
    requestedBy: { id: String(t.requestedBy), name: t.requestedByName },
    completedBy: t.completedByName ? { name: t.completedByName } : null,
    completedAt: t.completedAt ?? null,
    balanceBefore: money(t.balanceBefore),
    balanceAfter: money(t.balanceAfter),
    closed: t.closedAt ? { at: t.closedAt, by: t.closedByName, reason: t.closeReason } : null,
    reversalOf: t.reversalOf ? String(t.reversalOf) : null,
    reversedBy: t.reversedBy ? String(t.reversedBy) : null,
    reversed: t.reversedAt ? { at: t.reversedAt, by: t.reversedByName, reason: t.reversalReason } : null,
    createdAt: t.createdAt,
});

export const toEvent = (e) => ({ id: String(e._id), kind: e.kind, reference: e.reference ?? null, transaction: e.transaction ? String(e.transaction) : null, by: e.byName, at: e.createdAt, details: e.details ?? null });

/* ─── Settings ───────────────────────────────────────────────────────────────────────────────── */

export const getSettings = async () => (await SafekeepingSettings.findById("settings").lean()) ?? (await SafekeepingSettings.create({ _id: "settings" })).toObject();
export const toSettings = (s) => ({ largeAmount: m(s.largeAmount), withdrawalNeedsApproval: s.withdrawalNeedsApproval, transferNeedsApproval: s.transferNeedsApproval, useNeedsApproval: s.useNeedsApproval, updatedBy: s.updatedByName ?? null, updatedAt: s.updatedAt ?? null });

export async function saveSettings(req, input) {
    const before = await getSettings();
    const next = { largeAmount: toMinor(input.largeAmount, "largeAmount"), withdrawalNeedsApproval: input.withdrawalNeedsApproval, transferNeedsApproval: input.transferNeedsApproval, useNeedsApproval: input.useNeedsApproval, updatedByName: displayName(req.user) };
    const after = await SafekeepingSettings.findOneAndUpdate({ _id: "settings" }, { $set: next }, { upsert: true, returnDocument: "after" }).lean();
    await audit(req, "safekeeping.settings", { meta: { before: toSettings(before), after: toSettings(after) } });
    return after;
}

/* ─── Owners ─────────────────────────────────────────────────────────────────────────────────── */

const event = (req, owner, kind, { tx = null, details = null } = {}, session) =>
    SafekeepingEvent.create([{ owner, transaction: tx?._id ?? null, reference: tx?.reference ?? null, kind, by: req.user._id, byName: displayName(req.user), details }], session ? { session } : {});

const ownerFields = (input) => ({
    name: cleanName(input.name),
    normalizedName: normalizeName(input.name),
    phone: input.phone ?? "",
    phoneDigits: String(input.phone ?? "").replace(/\D/g, ""),
    idNumber: input.idNumber ?? "",
    address: input.address ?? "",
    notes: input.notes ?? "",
});

export async function createOwner(req, input) {
    const f = ownerFields(input);
    if (f.phoneDigits.length >= 6) {
        const same = await SafekeepingOwner.findOne({ phoneDigits: f.phoneDigits, isArchived: false }).lean();
        if (same) throw new AppError(409, "OWNER_EXISTS", `${same.name} already has this phone number.`, { owner: toOwner(same), fields: { phone: "Already used" } });
    }
    const owner = await inTransaction(async (session) => {
        const [o] = await SafekeepingOwner.create([{ ...f, createdBy: req.user._id, createdByName: displayName(req.user) }], { session });
        await event(req, o._id, "owner.created", { details: { name: o.name, phone: o.phone } }, session);
        return o.toObject();
    });
    await audit(req, "safekeeping.owner.create", { meta: { owner: String(owner._id), name: owner.name } });
    return owner;
}

/** Contact changes never rewrite history: every transaction keeps the name and phone it had. */
export async function updateOwner(req, id, input) {
    const before = await SafekeepingOwner.findById(id).lean();
    if (!before) throw notFound("Safekeeping owner not found");
    const f = ownerFields({ ...before, ...input });
    const changed = Object.fromEntries(["name", "phone", "idNumber", "address", "notes"].filter((k) => (before[k] ?? "") !== f[k]).map((k) => [k, { from: before[k] ?? "", to: f[k] }]));
    if (!Object.keys(changed).length) return before;
    const after = await inTransaction(async (session) => {
        const o = await SafekeepingOwner.findByIdAndUpdate(id, { $set: f }, { session, returnDocument: "after" }).lean();
        await event(req, o._id, "owner.updated", { details: changed }, session);
        return o;
    });
    await audit(req, "safekeeping.owner.update", { meta: { owner: String(id), changed } });
    return after;
}

/* ─── Effects of a completed transaction ─────────────────────────────────────────────────────── */

/** What completing `t` does to the owner's balances and which ledger rows it writes. */
function effectOf(t) {
    const a = t.amount;
    const method = t.method ?? null;
    const row = (account, side) => ({ account, method: account === "HELD" ? method : null, debit: side === "dr" ? a : 0, credit: side === "cr" ? a : 0 });
    switch (t.type) {
        case "DEPOSIT":
            return { dOwed: a, dUsed: 0, rows: [row("HELD", "dr"), row("LIABILITY", "cr")], totals: { "totals.deposits": a }, cash: method === "cash" ? a : 0 };
        case "WITHDRAWAL":
            return { dOwed: -a, dUsed: 0, rows: [row("LIABILITY", "dr"), row("HELD", "cr")], totals: { "totals.withdrawals": a }, cash: method === "cash" ? -a : 0 };
        case "TRANSFER":
            return { dOwed: -a, dUsed: 0, rows: [row("LIABILITY", "dr"), row("HELD", "cr")], totals: { "totals.transfers": a }, cash: method === "cash" ? -a : 0 };
        case "BUSINESS_USE":
            // The business takes held money for itself; what it does with it is recorded where it is spent.
            return { dOwed: 0, dUsed: a, rows: [row("BUSINESS_USE", "dr"), row("HELD", "cr")], totals: { "totals.used": a }, cash: 0 };
        case "BUSINESS_REPAY":
            return { dOwed: 0, dUsed: -a, rows: [row("HELD", "dr"), row("BUSINESS_USE", "cr")], totals: { "totals.repaid": a }, cash: 0 };
        case "ADJUSTMENT":
            return t.direction === -1
                ? { dOwed: -a, dUsed: 0, rows: [row("LIABILITY", "dr"), row("HELD", "cr")], totals: { "totals.adjustments": -a }, cash: 0 }
                : { dOwed: a, dUsed: 0, rows: [row("HELD", "dr"), row("LIABILITY", "cr")], totals: { "totals.adjustments": a }, cash: 0 };
        default:
            throw new Error(`No effect for ${t.type}`);
    }
}

const mirror = (e) => ({ dOwed: -e.dOwed, dUsed: -e.dUsed, rows: e.rows.map((r) => ({ ...r, debit: r.credit, credit: r.debit })), totals: Object.fromEntries(Object.entries(e.totals).map(([k, v]) => [k, -v])), cash: -e.cash });

/** Why an effect can't be applied to these balances (null = fine). */
function blocker(owner, e, t) {
    const owed = owner.owed + e.dOwed;
    const used = owner.used + e.dUsed;
    const held = owner.owed - owner.used;
    if (owed < 0) return `That is more than ${owner.name} is owed (${m(owner.owed)}).`;
    if (used < 0) return `The business only owes ${m(owner.used)} back to this account.`;
    if (owed - used < 0) {
        return MONEY_OUT.includes(t.type) && owner.used > 0
            ? `Only ${m(held)} is held for ${owner.name} — the business is still using ${m(owner.used)}. Register the business repayment first.`
            : `Only ${m(held)} is held for ${owner.name}.`;
    }
    return null;
}

/**
 * Apply a completed transaction's effect inside `session`: guarded balance update, ledger rows, cache.
 * Returns { before, after } balances. Throws 409 if the balance changed and no longer allows it.
 */
async function applyEffect(t, e, session) {
    const guard = {
        _id: t.owner,
        $expr: {
            $and: [
                { $gte: [{ $add: ["$owed", e.dOwed] }, 0] },
                { $gte: [{ $add: ["$used", e.dUsed] }, 0] },
                { $gte: [{ $subtract: [{ $add: ["$owed", e.dOwed] }, { $add: ["$used", e.dUsed] }] }, 0] },
            ],
        },
    };
    const after = await SafekeepingOwner.findOneAndUpdate(guard, { $inc: { owed: e.dOwed, used: e.dUsed, ...e.totals }, $set: { lastActivityAt: new Date() } }, { session, returnDocument: "after" }).lean();
    if (!after) {
        const now = await SafekeepingOwner.findById(t.owner).session(session).lean();
        throw new AppError(409, "INSUFFICIENT_SAFEKEEPING", blocker(now, e, t) ?? "The balance changed. Reload and try again.");
    }
    const before = { owed: after.owed - e.dOwed, used: after.used - e.dUsed };
    await SafekeepingLedger.create(
        e.rows.map((r) => ({ ...r, transaction: t._id, reference: t.reference, owner: t.owner })),
        { session, ordered: true }
    );
    return { before: snap(before), after: snap(after) };
}

/** Repayments go to the oldest open business uses (or the one chosen). */
async function allocateRepayment(t, session, useId) {
    const filter = { owner: t.owner, type: "BUSINESS_USE", status: "completed", outstanding: { $gt: 0 }, ...(useId ? { _id: oid(useId) } : {}) };
    const uses = await SafekeepingTransaction.find(filter).sort({ completedAt: 1, _id: 1 }).session(session).lean();
    let left = t.amount;
    const allocations = [];
    for (const u of uses) {
        if (!left) break;
        const take = Math.min(left, u.outstanding);
        const r = await SafekeepingTransaction.updateOne({ _id: u._id, outstanding: { $gte: take } }, { $inc: { outstanding: -take } }, { session });
        if (r.matchedCount !== 1) throw new AppError(409, "SAFEKEEPING_CHANGED", "A business use changed meanwhile. Try again.");
        allocations.push({ transaction: u._id, reference: u.reference, amount: take });
        left -= take;
    }
    if (left > 0) throw badRequest(useId ? "That is more than this business use still owes." : "That is more than the business still owes this account.", { fields: { amount: "Too much" } });
    return allocations;
}

/** Complete `t` now (inside `session`). Returns the updated transaction document. */
async function complete(req, t, session, extra = {}) {
    const e = effectOf(t);
    const { before, after } = await applyEffect(t, e, session);
    const set = { status: "completed", completedBy: req.user._id, completedByName: displayName(req.user), completedAt: new Date(), balanceBefore: before, balanceAfter: after, cashEffect: e.cash, ...extra };
    if (t.type === "BUSINESS_USE") set.outstanding = t.amount;
    if (t.type === "BUSINESS_REPAY") set.allocations = await allocateRepayment(t, session, t._useId);
    const done = await SafekeepingTransaction.findOneAndUpdate({ _id: t._id, status: { $in: ["pending_authorization", "pending_payment", "new"] } }, { $set: set }, { session, returnDocument: "after" }).lean();
    if (!done) throw new AppError(409, "SAFEKEEPING_CHANGED", "This transaction changed meanwhile. Reload and try again.");
    await event(req, t.owner, "tx.completed", { tx: done, details: { type: t.type, amount: m(t.amount), before: money(before), after: money(after) } }, session);
    return done;
}

/* ─── Approval rules ─────────────────────────────────────────────────────────────────────────── */

function requiredApproval(type, amount, settings) {
    if (NEEDS_LARGE_CHECK.includes(type) && amount >= settings.largeAmount) return "super_admin";
    if (type === "ADJUSTMENT") return "manager";
    if (type === "BUSINESS_USE" && settings.useNeedsApproval) return "manager";
    if (type === "WITHDRAWAL" && settings.withdrawalNeedsApproval) return "manager";
    if (type === "TRANSFER" && settings.transferNeedsApproval) return "manager";
    return "none";
}
const canApprove = (user, level) => (level === "super_admin" ? user.role === SUPER_ADMIN_ROLE : level === "manager" ? can(user, "safekeeping:approve") : true);

/* ─── Create ─────────────────────────────────────────────────────────────────────────────────── */

/**
 * Register a transaction for an owner. It completes immediately when no approval is needed (or the person
 * registering it may approve it) and the money changes hands now; otherwise it waits.
 */
export async function createTransaction(req, ownerId, input) {
    const type = input.type;
    if (!can(req.user, TYPE_PERMISSION[type])) throw forbidden("You don't have permission for this kind of safekeeping transaction.");
    if (input.idempotencyKey) {
        const prior = await SafekeepingTransaction.findOne({ requestedBy: req.user._id, idempotencyKey: input.idempotencyKey }).lean();
        if (prior) return { transaction: prior, replayed: true };
    }
    const owner = await SafekeepingOwner.findById(ownerId).lean();
    if (!owner || owner.isArchived) throw notFound("Safekeeping owner not found");
    const amount = toMinor(input.amount);
    const direction = type === "ADJUSTMENT" ? (input.direction === -1 ? -1 : 1) : 1;

    // What each kind of transaction must say.
    if (type !== "ADJUSTMENT" && !input.method) throw badRequest("Choose how the money moves (cash, bank…)", { fields: { method: "Required" } });
    if (type === "TRANSFER") {
        if (!input.recipient?.name?.trim()) throw badRequest("Enter who receives the money", { fields: { "recipient.name": "Required" } });
        if (!input.authorization?.method) throw badRequest("Record how the owner gave this instruction", { fields: { "authorization.method": "Required" } });
    }
    if (["BUSINESS_USE", "ADJUSTMENT"].includes(type) && !input.reason?.trim()) throw badRequest("Explain why", { fields: { reason: "Required" } });

    // Early, friendly check (the real one is the guarded update at completion).
    const pre = effectOf({ type, amount, direction, method: input.method });
    const why = blocker(owner, pre, { type });
    if (why) throw new AppError(409, "INSUFFICIENT_SAFEKEEPING", why);
    if (type === "BUSINESS_REPAY" && input.useId) {
        const use = await SafekeepingTransaction.findOne({ _id: oid(input.useId), owner: owner._id, type: "BUSINESS_USE", status: "completed" }).lean();
        if (!use) throw badRequest("Choose an open business use", { fields: { useId: "Not found" } });
        if (use.outstanding < amount) throw badRequest(`This business use only has ${m(use.outstanding)} left to repay.`, { fields: { amount: "Too much" } });
    }

    const settings = await getSettings();
    const level = requiredApproval(type, amount, settings);
    const selfApproved = level !== "none" && canApprove(req.user, level);
    const approved = level === "none" || selfApproved;
    const handOverLater = MONEY_OUT.includes(type) && input.handedOver === false;
    if (type === "TRANSFER" && approved && !handOverLater && !input.recipientReceived) throw badRequest("Confirm that the recipient received the money (or register it as not handed over yet)", { fields: { recipientReceived: "Required" } });

    await ensureCounter("safekeeping");
    try {
        const tx = await inTransaction(async (session) => {
            const reference = `SK-${String(await nextSequence("safekeeping", session)).padStart(6, "0")}`;
            const now = new Date();
            const [t] = await SafekeepingTransaction.create(
                [
                    {
                        reference,
                        owner: owner._id,
                        ownerName: owner.name,
                        ownerPhone: owner.phone ?? "",
                        type,
                        direction,
                        amount,
                        method: type === "ADJUSTMENT" ? null : input.method,
                        status: approved ? "pending_payment" : "pending_authorization", // completed right below when the money changes hands now
                        depositorName: type === "DEPOSIT" ? input.depositorName?.trim() || owner.name : "",
                        recipient: type === "TRANSFER" ? { name: input.recipient.name.trim(), phone: input.recipient.phone ?? "", idNumber: input.recipient.idNumber ?? "" } : undefined,
                        authorization: input.authorization?.method ? { method: input.authorization.method, givenAt: input.authorization.givenAt ? new Date(input.authorization.givenAt) : now, reference: input.authorization.reference ?? "", note: input.authorization.note ?? "" } : undefined,
                        reason: input.reason ?? "",
                        externalReference: input.externalReference ?? "",
                        expectedRepaymentDate: type === "BUSINESS_USE" && input.expectedRepaymentDate ? new Date(input.expectedRepaymentDate) : null,
                        requiredApproval: level,
                        approvals: selfApproved ? [{ by: req.user._id, byName: displayName(req.user), role: req.user.role, at: now, note: "Registered and approved by the same authorized person" }] : [],
                        requestedBy: req.user._id,
                        requestedByName: displayName(req.user),
                        idempotencyKey: input.idempotencyKey ?? null,
                    },
                ],
                { session }
            );
            await event(req, owner._id, "tx.requested", { tx: t, details: { type, amount: m(amount), requiredApproval: level } }, session);
            if (selfApproved) await event(req, owner._id, "tx.approved", { tx: t, details: { level, self: true } }, session);
            if (!approved || handOverLater) return t.toObject();
            const doc = t.toObject();
            doc._useId = input.useId;
            const extra = type === "TRANSFER" ? { recipientConfirmed: { at: now, byName: displayName(req.user), note: input.recipientNote ?? "" } } : {};
            if (type === "TRANSFER") await event(req, owner._id, "recipient.confirmed", { tx: t, details: { recipient: t.recipient.name } }, session);
            return complete(req, doc, session, extra);
        });
        await audit(req, `safekeeping.${type.toLowerCase()}`, { meta: { reference: tx.reference, owner: owner.name, amount: m(amount), status: tx.status } });
        return { transaction: tx, replayed: false };
    } catch (err) {
        if (err?.code === 11000 && input.idempotencyKey) {
            const prior = await SafekeepingTransaction.findOne({ requestedBy: req.user._id, idempotencyKey: input.idempotencyKey }).lean();
            if (prior) return { transaction: prior, replayed: true };
        }
        throw err;
    }
}

/* ─── Approve / reject / complete / cancel ───────────────────────────────────────────────────── */

async function load(id) {
    const t = await SafekeepingTransaction.findById(id).lean();
    if (!t) throw notFound("Transaction not found");
    return t;
}

export async function approveTransaction(req, id, note = "") {
    const t = await load(id);
    if (t.status !== "pending_authorization") throw conflict("This transaction isn't waiting for approval.");
    if (!canApprove(req.user, t.requiredApproval)) throw forbidden(t.requiredApproval === "super_admin" ? "This amount needs the super admin's approval." : "You can't approve safekeeping transactions.");
    // Four eyes: someone else approves (the super admin may approve anything).
    if (String(t.requestedBy) === String(req.user._id) && req.user.role !== SUPER_ADMIN_ROLE) throw forbidden("Someone other than the person who registered it must approve it.");
    const done = await inTransaction(async (session) => {
        const now = new Date();
        const approval = { by: req.user._id, byName: displayName(req.user), role: req.user.role, at: now, note };
        const next = MONEY_OUT.includes(t.type) ? "pending_payment" : null; // money for the owner/recipient is handed over separately
        const r = await SafekeepingTransaction.findOneAndUpdate({ _id: t._id, status: "pending_authorization" }, { $push: { approvals: approval }, ...(next ? { $set: { status: next } } : {}) }, { session, returnDocument: "after" }).lean();
        if (!r) throw conflict("This transaction changed meanwhile.");
        await event(req, t.owner, "tx.approved", { tx: r, details: { level: t.requiredApproval, note } }, session);
        return next ? r : complete(req, r, session);
    });
    await audit(req, "safekeeping.approve", { meta: { reference: t.reference, type: t.type, amount: m(t.amount) } });
    return done;
}

/** Hand the money over (withdrawal / transfer that was waiting). Transfers need the recipient's confirmation. */
export async function completeTransaction(req, id, { recipientReceived = false, note = "" } = {}) {
    const t = await load(id);
    if (t.status !== "pending_payment") throw conflict(t.status === "pending_authorization" ? "This transaction still needs approval." : "This transaction isn't waiting to be paid.");
    if (!can(req.user, TYPE_PERMISSION[t.type])) throw forbidden("You don't have permission to hand over this money.");
    if (t.type === "TRANSFER" && !recipientReceived) throw badRequest("Confirm that the recipient received the money", { fields: { recipientReceived: "Required" } });
    const done = await inTransaction(async (session) => {
        const extra = t.type === "TRANSFER" ? { recipientConfirmed: { at: new Date(), byName: displayName(req.user), note } } : {};
        if (t.type === "TRANSFER") await event(req, t.owner, "recipient.confirmed", { tx: t, details: { recipient: t.recipient?.name, note } }, session);
        return complete(req, t, session, extra);
    });
    await audit(req, "safekeeping.complete", { meta: { reference: t.reference, type: t.type, amount: m(t.amount) } });
    return done;
}

export async function closeTransaction(req, id, kind, reason) {
    const t = await load(id);
    if (!["pending_authorization", "pending_payment"].includes(t.status)) throw conflict("Only a transaction that hasn't been completed can be " + (kind === "rejected" ? "rejected." : "cancelled."));
    if (kind === "rejected" && !can(req.user, "safekeeping:approve")) throw forbidden("You can't reject safekeeping transactions.");
    if (kind === "cancelled" && String(t.requestedBy) !== String(req.user._id) && !can(req.user, "safekeeping:approve")) throw forbidden("Only the person who registered it or an approver can cancel it.");
    const done = await inTransaction(async (session) => {
        const r = await SafekeepingTransaction.findOneAndUpdate({ _id: t._id, status: t.status }, { $set: { status: kind, closedAt: new Date(), closedByName: displayName(req.user), closeReason: reason } }, { session, returnDocument: "after" }).lean();
        if (!r) throw conflict("This transaction changed meanwhile.");
        await event(req, t.owner, kind === "rejected" ? "tx.rejected" : "tx.cancelled", { tx: r, details: { reason } }, session);
        return r;
    });
    await audit(req, `safekeeping.${kind === "rejected" ? "reject" : "cancel"}`, { meta: { reference: t.reference, reason } });
    return done;
}

/* ─── Reverse ────────────────────────────────────────────────────────────────────────────────── */

/** Undo a completed transaction with a separate REVERSAL transaction. The original stays, marked reversed. */
export async function reverseTransaction(req, id, reason, idempotencyKey) {
    const t = await load(id);
    if (t.status !== "completed") throw conflict(t.status === "reversed" ? "This transaction was already reversed." : "Only completed transactions can be reversed.");
    if (t.type === "REVERSAL") throw conflict("A reversal can't be reversed. Register a new transaction instead.");
    if (t.type === "BUSINESS_USE" && t.outstanding !== t.amount) throw conflict("Part of this business use was already repaid. Reverse those repayments first.");
    await ensureCounter("safekeeping");
    const out = await inTransaction(async (session) => {
        const reference = `SK-${String(await nextSequence("safekeeping", session)).padStart(6, "0")}`;
        const now = new Date();
        const [rv] = await SafekeepingTransaction.create(
            [
                {
                    reference,
                    owner: t.owner,
                    ownerName: t.ownerName,
                    ownerPhone: t.ownerPhone,
                    type: "REVERSAL",
                    amount: t.amount,
                    method: t.method,
                    status: "completed",
                    reason,
                    reversalOf: t._id,
                    requestedBy: req.user._id,
                    requestedByName: displayName(req.user),
                    completedBy: req.user._id,
                    completedByName: displayName(req.user),
                    completedAt: now,
                    idempotencyKey: idempotencyKey ?? null,
                },
            ],
            { session }
        );
        const e = mirror(effectOf(t));
        const { before, after } = await applyEffect({ ...t, _id: rv._id, reference, type: "REVERSAL" }, e, session);
        if (t.type === "BUSINESS_USE") await SafekeepingTransaction.updateOne({ _id: t._id }, { $set: { outstanding: 0 } }, { session });
        if (t.type === "BUSINESS_REPAY") {
            for (const a of t.allocations ?? []) await SafekeepingTransaction.updateOne({ _id: a.transaction }, { $inc: { outstanding: a.amount } }, { session });
        }
        const orig = await SafekeepingTransaction.findOneAndUpdate({ _id: t._id, status: "completed" }, { $set: { status: "reversed", reversedBy: rv._id, reversedAt: now, reversedByName: displayName(req.user), reversalReason: reason } }, { session, returnDocument: "after" }).lean();
        if (!orig) throw conflict("This transaction changed meanwhile.");
        const reversal = await SafekeepingTransaction.findByIdAndUpdate(rv._id, { $set: { balanceBefore: before, balanceAfter: after, cashEffect: e.cash } }, { session, returnDocument: "after" }).lean();
        await event(req, t.owner, "tx.reversed", { tx: orig, details: { reversal: reference, reason, before: money(before), after: money(after) } }, session);
        return { original: orig, reversal };
    });
    await audit(req, "safekeeping.reverse", { meta: { reference: t.reference, reversal: out.reversal.reference, reason } });
    return out;
}

/* ─── Reads ──────────────────────────────────────────────────────────────────────────────────── */

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function listOwners({ search = "", status = "all", page = 1, limit = 24 }) {
    const q = { isArchived: false };
    if (search) {
        const digits = search.replace(/\D/g, "");
        q.$or = [{ normalizedName: { $regex: escapeRegex(normalizeName(search)) } }, ...(digits.length >= 3 ? [{ phoneDigits: { $regex: digits.replace(/^(252|0)/, "") } }] : [])];
    }
    if (status === "active") q.owed = { $gt: 0 };
    if (status === "used") q.used = { $gt: 0 };
    const [rows, total] = await Promise.all([SafekeepingOwner.find(q).sort({ owed: -1, name: 1 }).skip((page - 1) * limit).limit(limit).lean(), SafekeepingOwner.countDocuments(q)]);
    return { items: rows.map(toOwner), total, page, pages: Math.max(1, Math.ceil(total / limit)) };
}

export async function ownerProfile(id) {
    const o = await SafekeepingOwner.findById(id).lean();
    if (!o) throw notFound("Safekeeping owner not found");
    const [pending, openUses] = await Promise.all([
        SafekeepingTransaction.find({ owner: o._id, status: { $in: ["pending_authorization", "pending_payment"] } }).sort({ createdAt: -1 }).lean(),
        SafekeepingTransaction.find({ owner: o._id, type: "BUSINESS_USE", status: "completed", outstanding: { $gt: 0 } }).sort({ completedAt: 1 }).lean(),
    ]);
    return { owner: toOwner(o), pending: pending.map(toTx), openUses: openUses.map(toTx) };
}

const day = (s, end) => new Date(`${s}T${end ? "23:59:59.999" : "00:00:00"}`);

export async function listTransactions(f, { page = 1, limit = 25 } = {}) {
    const q = {};
    if (f.ownerId) q.owner = oid(f.ownerId);
    if (f.type) q.type = f.type;
    if (f.status) q.status = f.status === "pending" ? { $in: ["pending_authorization", "pending_payment"] } : f.status;
    if (f.method) q.method = f.method;
    if (f.by) q.$or = [{ requestedBy: oid(f.by) }, { completedBy: oid(f.by) }];
    if (f.from || f.to) q.createdAt = { ...(f.from ? { $gte: day(f.from) } : {}), ...(f.to ? { $lte: day(f.to, true) } : {}) };
    if (f.search) q.$and = [{ $or: [{ reference: { $regex: escapeRegex(f.search.toUpperCase()) } }, { ownerName: { $regex: escapeRegex(f.search), $options: "i" } }, { "recipient.name": { $regex: escapeRegex(f.search), $options: "i" } }] }];
    const [rows, total, byType] = await Promise.all([
        SafekeepingTransaction.find(q).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        SafekeepingTransaction.countDocuments(q),
        // Totals count what actually happened: completed, not reversed, reversals themselves excluded.
        SafekeepingTransaction.aggregate([{ $match: { ...q, status: "completed", type: { $ne: "REVERSAL" } } }, { $group: { _id: "$type", amount: { $sum: { $multiply: ["$amount", { $ifNull: ["$direction", 1] }] } }, count: { $sum: 1 } } }]),
    ]);
    return { items: rows.map(toTx), total, page, pages: Math.max(1, Math.ceil(total / limit)), totals: Object.fromEntries(byType.map((b) => [b._id, { amount: m(b.amount), count: b.count }])) };
}

export async function ownerEvents(ownerId, { page = 1, limit = 50 } = {}) {
    const q = { owner: oid(ownerId) };
    const [rows, total] = await Promise.all([SafekeepingEvent.find(q).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), SafekeepingEvent.countDocuments(q)]);
    return { items: rows.map(toEvent), total, page, pages: Math.max(1, Math.ceil(total / limit)) };
}

/** Dashboard: totals, liability vs held vs used, where the money is, pending work and a 12-month view. */
export async function summary() {
    const start = new Date();
    start.setMonth(start.getMonth() - 11, 1);
    start.setHours(0, 0, 0, 0);
    const [[o], pending, transfers, uses, byMethod, monthly, pendingList, topOwners] = await Promise.all([
        SafekeepingOwner.aggregate([
            { $match: { isArchived: false } },
            {
                $group: {
                    _id: null,
                    owed: { $sum: "$owed" },
                    used: { $sum: "$used" },
                    active: { $sum: { $cond: [{ $gt: ["$owed", 0] }, 1, 0] } },
                    owners: { $sum: 1 },
                    deposits: { $sum: "$totals.deposits" },
                    withdrawals: { $sum: "$totals.withdrawals" },
                    transfers: { $sum: "$totals.transfers" },
                    usedTotal: { $sum: "$totals.used" },
                    repaid: { $sum: "$totals.repaid" },
                    adjustments: { $sum: "$totals.adjustments" },
                },
            },
        ]),
        SafekeepingTransaction.aggregate([{ $match: { status: { $in: ["pending_authorization", "pending_payment"] } } }, { $group: { _id: "$status", n: { $sum: 1 }, amount: { $sum: "$amount" } } }]),
        SafekeepingTransaction.countDocuments({ type: "TRANSFER", status: "completed" }),
        SafekeepingTransaction.aggregate([{ $match: { type: "BUSINESS_USE", status: "completed", outstanding: { $gt: 0 } } }, { $group: { _id: null, n: { $sum: 1 }, amount: { $sum: "$outstanding" }, overdue: { $sum: { $cond: [{ $and: [{ $ne: ["$expectedRepaymentDate", null] }, { $lt: ["$expectedRepaymentDate", new Date()] }] }, 1, 0] } } } }]),
        SafekeepingLedger.aggregate([{ $match: { account: "HELD" } }, { $group: { _id: "$method", amount: { $sum: { $subtract: ["$debit", "$credit"] } } } }, { $match: { amount: { $ne: 0 } } }, { $sort: { amount: -1 } }]),
        SafekeepingLedger.aggregate([
            { $match: { createdAt: { $gte: start } } },
            { $group: { _id: { month: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, account: "$account" }, debit: { $sum: "$debit" }, credit: { $sum: "$credit" } } },
        ]),
        SafekeepingTransaction.find({ status: { $in: ["pending_authorization", "pending_payment"] } }).sort({ createdAt: 1 }).limit(10).lean(),
        SafekeepingOwner.find({ isArchived: false, owed: { $gt: 0 } }).sort({ owed: -1 }).limit(6).lean(),
    ]);
    const months = [];
    for (let i = 0; i < 12; i++) {
        const d = new Date(start.getFullYear(), start.getMonth() + i, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        const row = (acc) => monthly.find((x) => x._id.month === key && x._id.account === acc) ?? { debit: 0, credit: 0 };
        // Money in = held increases from the owner's side (liability credits); out = liability debits; use = receivable debits.
        months.push({ month: key, received: m(row("LIABILITY").credit), paidOut: m(row("LIABILITY").debit), used: m(row("BUSINESS_USE").debit), repaid: m(row("BUSINESS_USE").credit) });
    }
    const p = Object.fromEntries(pending.map((x) => [x._id, x]));
    const owed = o?.owed ?? 0;
    const used = o?.used ?? 0;
    return {
        liability: m(owed),
        held: m(owed - used),
        usedOutstanding: m(used),
        owners: o?.owners ?? 0,
        activeOwners: o?.active ?? 0,
        totals: { received: m(o?.deposits), returned: m(o?.withdrawals), transferred: m(o?.transfers), used: m(o?.usedTotal), repaid: m(o?.repaid), adjustments: m(o?.adjustments) },
        pending: { authorization: p.pending_authorization?.n ?? 0, payment: p.pending_payment?.n ?? 0, amount: m((p.pending_authorization?.amount ?? 0) + (p.pending_payment?.amount ?? 0)) },
        transfersCount: transfers,
        unsettledUses: { count: uses[0]?.n ?? 0, amount: m(uses[0]?.amount), overdue: uses[0]?.overdue ?? 0 },
        heldByMethod: byMethod.map((b) => ({ method: b._id ?? "other", amount: m(b.amount) })),
        months,
        pendingList: pendingList.map(toTx),
        topOwners: topOwners.map(toOwner),
    };
}

/**
 * Reconciliation: the cached balances must equal the ledger, and every transaction's entries must balance.
 * Returns the mismatches (empty = everything agrees).
 */
export async function reconcile() {
    const [perOwner, perTx, owners] = await Promise.all([
        SafekeepingLedger.aggregate([{ $group: { _id: { owner: "$owner", account: "$account" }, debit: { $sum: "$debit" }, credit: { $sum: "$credit" } } }]),
        SafekeepingLedger.aggregate([{ $group: { _id: "$transaction", debit: { $sum: "$debit" }, credit: { $sum: "$credit" } } }, { $match: { $expr: { $ne: ["$debit", "$credit"] } } }]),
        SafekeepingOwner.find({}, { name: 1, owed: 1, used: 1 }).lean(),
    ]);
    const get = (owner, account) => perOwner.find((r) => String(r._id.owner) === String(owner) && r._id.account === account) ?? { debit: 0, credit: 0 };
    const mismatches = [];
    for (const o of owners) {
        const owed = get(o._id, "LIABILITY").credit - get(o._id, "LIABILITY").debit;
        const used = get(o._id, "BUSINESS_USE").debit - get(o._id, "BUSINESS_USE").credit;
        const held = get(o._id, "HELD").debit - get(o._id, "HELD").credit;
        if (owed !== o.owed || used !== o.used || held !== o.owed - o.used) mismatches.push({ owner: String(o._id), name: o.name, cached: { owed: m(o.owed), used: m(o.used) }, ledger: { owed: m(owed), used: m(used), held: m(held) } });
    }
    return { mismatches, unbalancedTransactions: perTx.map((r) => String(r._id)) };
}
