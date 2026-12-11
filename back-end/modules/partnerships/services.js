import mongoose from "mongoose";
import { audit } from "../../services/audit.service.js";
import { notify } from "../../services/notification.service.js";
import { User } from "../../models/user.model.js";
import { env } from "../../config/env.js";
import { PARTNER_ROLE, SUPER_ADMIN_ROLE } from "../../config/permissions.js";
import { hashPassword } from "../../services/password.service.js";
import { revokeAllSessions } from "../../services/session.service.js";
import { resetToStartingPassword } from "../../services/account.service.js";
import { logger } from "../../utils/logger.js";
import { AppError, badRequest, conflict, notFound } from "../../utils/AppError.js";
import { priceFromMinor, priceInput, priceToMinor } from "../products/lib/money.js";
import { cleanName, normalizeName } from "../products/lib/names.js";
import { displayName, ensureCounter, escapeRegex, inTransaction, nextSequence } from "../products/services/common.js";
import { profitReport } from "../reports/services.js";
import { Partner, PartnerCapital, PartnerPayment, PartnershipEvent, PartnershipSettings, ProfitDistribution } from "./models.js";

/**
 * Partnerships & monthly profit distribution.
 *
 *   Net profit          = revenue − cost of goods − expenses          (the same figures as Finance reports)
 *   Partner share       = partner's investment ÷ all active partners' investments  (the owner has 100% until others join)
 *   Shop reserve        = a % of net profit (default in settings, changeable for each month), kept in the business
 *   Distributable       = net profit − shop reserve                     (0 when the month made a loss)
 *   Partner profit      = distributable × partner % ÷ 100               (rounded so the shares add up exactly)
 *
 * Only profit is ever distributed: investments are recorded on the partner and never paid out here, and
 * paying profit never changes a partner's share or investment. A finalized month keeps its figures for good.
 */

const FULL = 10_000; // 100% in basis points
const m = (v) => priceFromMinor(Math.round(v ?? 0));
const id = (v) => (v ? String(v._id ?? v) : null);
const oid = (v) => new mongoose.Types.ObjectId(String(v));
const signedMinor = (v) => Math.sign(v) * priceToMinor(Math.abs(v));
export const AUTOMATIC = "Automatic";

/** "33.33" → 3333 basis points. */
export function toBp(value, field = "share") {
    const s = String(value ?? "").trim();
    if (!/^\d+(\.\d{1,2})?$/.test(s) || Number(s) > 100) throw badRequest("Enter a share between 0 and 100 (at most 2 decimals)", { fields: { [field]: "Between 0 and 100" } });
    return Math.round(Number(s) * 100);
}
export const bpToPercent = (bp) => Math.round(bp ?? 0) / 100;

/* ─── Months ─────────────────────────────────────────────────────────────────────────────────── */

export const periodOf = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
export function monthBounds(period) {
    const [y, mo] = period.split("-").map(Number);
    if (!y || !mo || mo < 1 || mo > 12) throw badRequest("Use a month like 2026-11");
    const from = new Date(y, mo - 1, 1);
    const to = new Date(new Date(y, mo, 1).getTime() - 1);
    return { year: y, month: mo, from, to };
}
export function previousPeriod(now = new Date()) {
    return periodOf(new Date(now.getFullYear(), now.getMonth() - 1, 1));
}

/** The month's actual profit, from completed sales (net of returns), their cost and the month's expenses. */
export async function monthFigures(period) {
    const { from, to } = monthBounds(period);
    const s = (await profitReport({ from, to })).summary;
    const revenue = signedMinor(s.revenue);
    const costOfGoods = signedMinor(s.costOfGoods);
    const expenses = signedMinor(s.expenses);
    return { salesCount: s.salesCount, revenue, costOfGoods, grossProfit: revenue - costOfGoods, expenses, netProfit: revenue - costOfGoods - expenses };
}

/** How much of the profit stays in the shop. Never more than the profit; nothing on a loss. */
export function reserveFor(netProfit, { type, value }) {
    if (netProfit <= 0) return 0;
    const want = type === "percent" ? Math.round((netProfit * value) / FULL) : value;
    return Math.max(0, Math.min(netProfit, want));
}

/**
 * Split `total` by shares (basis points adding up to 100%) so the parts add up to exactly `total`:
 * everyone gets the rounded-down amount, then the leftover minor units go to the largest remainders.
 */
export function allocate(total, shares) {
    const sumBp = shares.reduce((s, x) => s + x.shareBp, 0);
    if (!sumBp || total <= 0) return shares.map((x) => ({ ...x, amount: 0 }));
    const rows = shares.map((x, i) => {
        const exact = (total * x.shareBp) / sumBp;
        return { ...x, amount: Math.floor(exact), rest: exact - Math.floor(exact), i };
    });
    let left = total - rows.reduce((s, r) => s + r.amount, 0);
    for (const r of [...rows].sort((a, b) => b.rest - a.rest || a.i - b.i)) {
        if (left <= 0) break;
        r.amount += 1;
        left -= 1;
    }
    return rows.map(({ rest: _r, i: _i, ...r }) => r);
}

/* ─── Serializers ────────────────────────────────────────────────────────────────────────────── */

export const paymentStatus = (a) => (a.amount <= 0 ? "none" : a.paid <= 0 ? "unpaid" : a.paid < a.amount ? "partial" : "paid");

export const toPartner = (p, totals) => ({
    id: id(p._id),
    name: p.name,
    phone: p.phone ?? "",
    email: p.email ?? "",
    address: p.address ?? "",
    notes: p.notes ?? "",
    investment: m(p.investment),
    share: bpToPercent(p.shareBp),
    isOwner: Boolean(p.isOwner),
    login: { enabled: Boolean(p.loginEnabled), hasAccount: Boolean(p.user) },
    joinedAt: p.joinedAt ?? p.createdAt ?? null, // set automatically: the day the partner was added
    isActive: Boolean(p.isActive),
    deactivated: p.deactivatedAt ? { at: p.deactivatedAt, by: p.deactivatedByName, reason: p.deactivationReason ?? "" } : null,
    createdAt: p.createdAt,
    createdBy: { name: p.createdByName },
    ...(totals ? { allocated: m(totals.allocated), paid: m(totals.paid), outstanding: m(totals.allocated - totals.paid) } : {}),
});

const toAllocation = (a) => ({
    partner: { id: id(a.partner), name: a.partnerName },
    share: bpToPercent(a.shareBp),
    amount: m(a.amount),
    paid: m(a.paid),
    outstanding: m(a.amount - a.paid),
    status: paymentStatus(a),
    lastPaidAt: a.lastPaidAt ?? null,
});

const toFigures = (f) => ({ salesCount: f.salesCount ?? 0, revenue: m(f.revenue), costOfGoods: m(f.costOfGoods), grossProfit: m(f.grossProfit), expenses: m(f.expenses), netProfit: m(f.netProfit) });

export const toDistribution = (d) => {
    const allocated = d.allocations.reduce((s, a) => s + a.amount, 0);
    const paid = d.allocations.reduce((s, a) => s + a.paid, 0);
    return {
        id: id(d._id),
        number: d.number,
        period: d.period,
        year: d.year,
        month: d.month,
        figures: toFigures(d.figures),
        reserve: { type: d.reserve.type, value: d.reserve.type === "percent" ? bpToPercent(d.reserve.value) : m(d.reserve.value), amount: m(d.reserve.amount) },
        distributable: m(d.distributable),
        allocations: d.allocations.map(toAllocation),
        totals: { allocated: m(allocated), paid: m(paid), outstanding: m(allocated - paid) },
        status: d.status,
        paymentStatus: paymentStatus({ amount: allocated, paid }),
        note: d.note ?? "",
        auto: Boolean(d.auto),
        finalizedBy: { name: d.finalizedByName },
        finalizedAt: d.finalizedAt,
        voided: d.voidedAt ? { at: d.voidedAt, by: d.voidedByName, reason: d.voidReason } : null,
    };
};

export const toPayment = (p) => ({
    id: id(p._id),
    number: p.number,
    distribution: { id: id(p.distribution), period: p.period },
    partner: { id: id(p.partner), name: p.partnerName },
    amount: m(p.amount),
    method: p.method,
    paidAt: p.paidAt,
    reference: p.reference ?? "",
    note: p.note ?? "",
    remainingAfter: m(p.remainingAfter),
    createdBy: { name: p.createdByName },
    createdAt: p.createdAt,
    voided: p.voidedAt ? { at: p.voidedAt, by: p.voidedByName, reason: p.voidReason } : null,
});

export const toEvent = (e) => ({ id: id(e._id), kind: e.kind, period: e.period ?? null, partner: id(e.partner), distribution: id(e.distribution), payment: id(e.payment), by: e.byName, at: e.createdAt, details: e.details ?? null });

/* ─── Audit trail ────────────────────────────────────────────────────────────────────────────── */

const actorOf = (req) => (req ? { by: req.user._id, byName: displayName(req.user) } : { by: null, byName: AUTOMATIC });
const event = (req, kind, fields, session) => PartnershipEvent.create([{ ...actorOf(req), kind, ...fields }], session ? { session } : {});
const auditIf = (req, action, meta) => (req ? audit(req, action, { meta }) : Promise.resolve());

export async function listEvents({ partnerId, period, page = 1, limit = 50 }) {
    const q = { ...(partnerId ? { partner: partnerId } : {}), ...(period ? { period } : {}) };
    const [items, total] = await Promise.all([PartnershipEvent.find(q).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), PartnershipEvent.countDocuments(q)]);
    return { items: items.map(toEvent), total, page, pages: Math.max(1, Math.ceil(total / limit)) };
}

/* ─── Settings ───────────────────────────────────────────────────────────────────────────────── */

export const getSettings = async () => (await PartnershipSettings.findById("settings").lean()) ?? (await PartnershipSettings.findOneAndUpdate({ _id: "settings" }, { $setOnInsert: { _id: "settings" } }, { upsert: true, returnDocument: "after" }).lean());
export const toSettings = (s) => ({ reserveType: s.reserveType, reserveFixed: m(s.reserveFixed), reservePercent: bpToPercent(s.reservePercentBp), autoFinalize: Boolean(s.autoFinalize), updatedBy: s.updatedByName ?? null, updatedAt: s.updatedAt ?? null });
const reserveRule = (s) => ({ type: "percent", value: s.reservePercentBp ?? 0 });

export async function saveSettings(req, input) {
    const before = await getSettings();
    const next = {
        reserveType: "percent",
        reservePercentBp: toBp(input.reservePercent ?? 0, "reservePercent"),
        autoFinalize: Boolean(input.autoFinalize),
        updatedByName: displayName(req.user),
    };
    const after = await PartnershipSettings.findOneAndUpdate({ _id: "settings" }, { $set: next }, { upsert: true, returnDocument: "after" }).lean();
    await event(req, "settings.changed", { details: { before: toSettings(before), after: toSettings(after) } });
    await audit(req, "partnerships.settings", { meta: { before: toSettings(before), after: toSettings(after) } });
    return after;
}

/* ─── Partners ───────────────────────────────────────────────────────────────────────────────── */

/** All-time profit allocated to and paid to each partner, from finalized months. */
async function partnerTotals(partnerIds) {
    const match = { status: "final", ...(partnerIds ? { "allocations.partner": { $in: partnerIds.map(oid) } } : {}) };
    const rows = await ProfitDistribution.aggregate([{ $match: match }, { $unwind: "$allocations" }, { $group: { _id: "$allocations.partner", allocated: { $sum: "$allocations.amount" }, paid: { $sum: "$allocations.paid" } } }]);
    return new Map(rows.map((r) => [String(r._id), r]));
}

/**
 * The shop owner is a partner from the start, with 100% while nobody else has put money in.
 * Created once, from the super admin's account (whose sign-in is also the owner's).
 */
export async function ensureOwner() {
    if (await Partner.exists({ isOwner: true })) return;
    const boss = await User.findOne({ role: SUPER_ADMIN_ROLE, status: "active" }).sort({ createdAt: 1 }).lean();
    const name = boss ? displayName(boss) : "Owner";
    try {
        await inTransaction(async (session) => {
            const [p] = await Partner.create([{ name, normalizedName: normalizeName(name), phone: boss?.phone ?? "", email: boss?.email ?? "", isOwner: true, shareBp: FULL, joinedAt: new Date(), user: boss?._id ?? null, createdBy: boss?._id ?? new mongoose.Types.ObjectId(), createdByName: AUTOMATIC }], { session });
            await event(null, "partner.created", { partner: p._id, details: { name, share: 100, investment: 0, owner: true } }, session);
            await recomputeShares(null, session);
        });
    } catch (err) {
        if (err?.code !== 11000) throw err; // another request created it a moment ago
    }
}

/**
 * Shares come from the money: share = partner's investment ÷ all active partners' investments.
 * While nobody has put money in, the owner holds 100%. Rounded so they add up to exactly 100%.
 * Finalized months are never touched: they keep the shares they were finalized with.
 */
export async function recomputeShares(req, session) {
    const active = await Partner.find({ isActive: true }, null, { session }).sort({ isOwner: -1, createdAt: 1, _id: 1 }).lean();
    if (!active.length) return [];
    const total = active.reduce((s, p) => s + p.investment, 0);
    const next = total > 0 ? allocate(FULL, active.map((p) => ({ shareBp: p.investment }))).map((a) => a.amount) : active.map((p, i) => ((p.isOwner || (!active.some((x) => x.isOwner) && i === 0)) ? FULL : 0));
    const changes = active.map((p, i) => ({ partner: p._id, name: p.name, from: p.shareBp, to: next[i] })).filter((c) => c.from !== c.to);
    if (!changes.length) return [];
    await Partner.bulkWrite(changes.map((c) => ({ updateOne: { filter: { _id: c.partner }, update: { $set: { shareBp: c.to } } } })), { session });
    await event(req, "shares.changed", { details: { changes: changes.map((c) => ({ partner: String(c.partner), name: c.name, from: bpToPercent(c.from), to: bpToPercent(c.to) })) } }, session);
    return changes;
}

export async function listPartners({ includeInactive = true, search = "" } = {}) {
    await ensureOwner();
    const q = { ...(includeInactive ? {} : { isActive: true }), ...(search ? { name: { $regex: escapeRegex(search), $options: "i" } } : {}) };
    const partners = await Partner.find(q).sort({ isActive: -1, isOwner: -1, shareBp: -1, name: 1 }).lean();
    const totals = await partnerTotals();
    const items = partners.map((p) => toPartner(p, totals.get(String(p._id)) ?? { allocated: 0, paid: 0 }));
    const active = partners.filter((p) => p.isActive);
    const activeBp = active.reduce((s, p) => s + p.shareBp, 0);
    return { items, activeCount: active.length, totalShare: bpToPercent(activeBp), sharesComplete: activeBp === FULL, totalInvestment: m(active.reduce((s, p) => s + p.investment, 0)) };
}

const partnerFields = (input) => ({
    ...(input.name !== undefined ? { name: cleanName(input.name), normalizedName: normalizeName(input.name) } : {}),
    ...Object.fromEntries(["phone", "email", "address", "notes"].filter((k) => input[k] !== undefined).map((k) => [k, input[k]])),
});

const capital = (req, p, kind, amount, before, after, { date, reason = "", shareBefore = 0, shareAfter = 0 } = {}, session) =>
    PartnerCapital.create([{ partner: p._id, partnerName: p.name, kind, amount, before, after, shareBefore, shareAfter, date: date ?? new Date(), reason, ...actorOf(req) }], { session });

/** A new partner with the money they put in; everyone's share is worked out again. Phone is required. */
export async function createPartner(req, input) {
    await ensureOwner();
    const f = partnerFields(input);
    if (!String(f.phone ?? "").trim()) throw badRequest("Enter the partner's phone number", { fields: { phone: "Required" } });
    const investment = priceInput(input.investment ?? 0, "investment");
    const partner = await inTransaction(async (session) => {
        const [p] = await Partner.create([{ ...f, joinedAt: new Date(), investment, shareBp: 0, createdBy: req.user._id, createdByName: displayName(req.user) }], { session });
        await recomputeShares(req, session);
        const fresh = await Partner.findById(p._id, null, { session }).lean();
        await capital(req, fresh, "initial", investment, 0, investment, { date: fresh.joinedAt ?? new Date(), shareAfter: fresh.shareBp, reason: "Money put in when joining" }, session);
        await event(req, "partner.created", { partner: p._id, details: { name: p.name, share: bpToPercent(fresh.shareBp), investment: m(investment) } }, session);
        return fresh;
    });
    await audit(req, "partnerships.partner.create", { meta: { partner: String(partner._id), name: partner.name, investment: m(investment), share: bpToPercent(partner.shareBp) } });
    if (input.login?.enabled) await setPartnerLogin(req, partner._id, input.login);
    return Partner.findById(partner._id).lean();
}

const SHOWN = ["name", "phone", "email", "address", "notes"];

/** Contact details. Money is changed with adjustCapital (so every change is in the history). */
export async function updatePartner(req, partnerId, input) {
    const before = await Partner.findById(partnerId).lean();
    if (!before) throw notFound("Partner not found");
    const f = partnerFields(input);
    if (f.phone !== undefined && !String(f.phone).trim()) throw badRequest("Enter the partner's phone number", { fields: { phone: "Required" } });
    const changed = Object.fromEntries(SHOWN.filter((k) => f[k] !== undefined && String(before[k] ?? "") !== String(f[k] ?? "")).map((k) => [k, { from: before[k] ?? "", to: f[k] ?? "" }]));
    if (!Object.keys(changed).length) return before;
    const after = await inTransaction(async (session) => {
        const p = await Partner.findByIdAndUpdate(partnerId, { $set: f }, { session, returnDocument: "after" }).lean();
        await event(req, "partner.updated", { partner: p._id, details: changed }, session);
        return p;
    });
    if (after.user && (changed.name || changed.phone)) await User.updateOne({ _id: after.user, role: PARTNER_ROLE }, { $set: { ...splitName(after.name), phone: after.phone } });
    await audit(req, "partnerships.partner.update", { meta: { partner: String(partnerId), changed } });
    return after;
}

/**
 * An admin adds money to a partner's investment or takes some away. Every partner's share is worked
 * out again from the new amounts. It never touches finalized months or profit already owed.
 */
export async function adjustCapital(req, partnerId, { direction, amount: raw, reason, date }) {
    const amount = priceInput(raw, "amount", { emptyIsZero: false });
    if (amount <= 0) throw badRequest("Enter the amount", { fields: { amount: "Must be more than 0" } });
    const result = await inTransaction(async (session) => {
        const p = await Partner.findById(partnerId, null, { session }).lean();
        if (!p) throw notFound("Partner not found");
        if (!p.isActive) throw badRequest("Activate the partner before changing their money.");
        const after = direction === "decrease" ? p.investment - amount : p.investment + amount;
        if (after < 0) throw badRequest(`${p.name} only has ${m(p.investment)} in the business.`, { fields: { amount: `At most ${m(p.investment)}` } });
        await Partner.updateOne({ _id: p._id }, { $set: { investment: after } }, { session });
        const changes = await recomputeShares(req, session);
        const fresh = await Partner.findById(p._id, null, { session }).lean();
        const [entry] = await capital(req, fresh, direction, amount, p.investment, after, { date: date ? new Date(`${date}T12:00:00`) : new Date(), reason, shareBefore: p.shareBp, shareAfter: fresh.shareBp }, session);
        await event(req, direction === "decrease" ? "capital.decreased" : "capital.increased", { partner: p._id, details: { name: p.name, amount: m(amount), before: m(p.investment), after: m(after), reason, shares: changes.map((c) => `${c.name}: ${bpToPercent(c.from)}% → ${bpToPercent(c.to)}%`) } }, session);
        return { partner: fresh, entry: entry.toObject() };
    });
    await audit(req, "partnerships.capital", { meta: { partner: String(partnerId), direction, amount: m(amount), reason } });
    return result;
}

export const toCapital = (c) => ({ id: id(c._id), kind: c.kind, amount: m(c.amount), before: m(c.before), after: m(c.after), shareBefore: bpToPercent(c.shareBefore), shareAfter: bpToPercent(c.shareAfter), date: c.date, reason: c.reason ?? "", by: c.byName, at: c.createdAt });
export const capitalHistory = async (partnerId) => (await PartnerCapital.find({ partner: partnerId }).sort({ createdAt: -1, _id: -1 }).limit(500).lean()).map(toCapital);

/** A partner who leaves: their money no longer counts and the others' shares are worked out again. Profit already owed stays payable. */
export async function setPartnerActive(req, partnerId, active, reason = "") {
    const p = await Partner.findById(partnerId).lean();
    if (!p) throw notFound("Partner not found");
    if (p.isOwner && !active) throw badRequest("The owner can't be deactivated.");
    if (p.isActive === active) throw conflict(active ? "This partner is already active." : "This partner is already inactive.");
    const set = active ? { isActive: true, deactivatedAt: null, deactivatedByName: null, deactivationReason: null } : { isActive: false, shareBp: 0, deactivatedAt: new Date(), deactivatedByName: displayName(req.user), deactivationReason: reason };
    const after = await inTransaction(async (session) => {
        const doc = await Partner.findByIdAndUpdate(partnerId, { $set: set }, { session, returnDocument: "after" }).lean();
        await event(req, active ? "partner.activated" : "partner.deactivated", { partner: doc._id, details: active ? null : { reason, shareBefore: bpToPercent(p.shareBp) } }, session);
        await recomputeShares(req, session);
        return Partner.findById(partnerId, null, { session }).lean();
    });
    if (!active && after.user && after.loginEnabled) await setPartnerLogin(req, partnerId, { enabled: false });
    await audit(req, active ? "partnerships.partner.activate" : "partnerships.partner.deactivate", { meta: { partner: String(partnerId), name: p.name, reason } });
    return after;
}

/* ─── Partner sign-in ────────────────────────────────────────────────────────────────────────── */

const splitName = (full) => {
    const parts = cleanName(full).split(" ");
    return { firstName: parts[0].slice(0, 60), lastName: parts.slice(1).join(" ").slice(0, 60) };
};

/**
 * Let a partner sign in (with their email and the starting password; they choose their own at first
 * sign-in) or stop them. A signed-in partner sees only their own profit page. The owner signs in with
 * the super admin account and needs nothing here.
 */
export async function setPartnerLogin(req, partnerId, { enabled, email }) {
    const partner = await Partner.findById(partnerId);
    if (!partner) throw notFound("Partner not found");
    if (partner.isOwner) throw badRequest("The owner signs in with their own account.");
    let user = partner.user ? await User.findById(partner.user) : null;
    if (!enabled) {
        if (user && user.status !== "disabled") {
            user.status = "disabled";
            await user.save();
            await revokeAllSessions(user._id, "partner_login_disabled");
        }
        partner.loginEnabled = false;
        await partner.save();
        await audit(req, "partnerships.login.disable", { meta: { partner: String(partner._id) } });
        return partner.toObject();
    }
    if (!partner.isActive) throw badRequest("Activate the partner first.");
    const clean = String(email ?? partner.email ?? "").trim().toLowerCase();
    if (!clean) throw badRequest("Enter the partner's email to let them sign in", { fields: { email: "Required to sign in" } });
    const taken = await User.findOne({ email: clean, ...(user ? { _id: { $ne: user._id } } : {}) }).lean();
    if (taken) throw new AppError(409, "EMAIL_TAKEN", "Another account already uses this email.", { fields: { email: "Already used by another account" } });
    if (!user) {
        user = await User.create({
            ...splitName(partner.name),
            email: clean,
            phone: partner.phone ?? "",
            role: PARTNER_ROLE,
            password: await hashPassword(env.defaultPasswords.customer),
            passwordSet: true,
            mustChangePassword: true,
            emailVerified: true,
            emailVerifiedAt: new Date(),
            invitedBy: req.user._id,
        });
    } else {
        user.email = clean;
        user.status = "active";
        user.emailVerified = true;
        await user.save();
    }
    partner.user = user._id;
    partner.email = clean;
    partner.loginEnabled = true;
    await partner.save();
    await event(req, "partner.login", { partner: partner._id, details: { email: clean } });
    await audit(req, "partnerships.login.enable", { user: user._id, meta: { partner: String(partner._id) } });
    return partner.toObject();
}

export async function resetPartnerPassword(req, partnerId) {
    const p = await Partner.findById(partnerId).lean();
    if (!p?.user || !p.loginEnabled || p.isOwner) throw badRequest("This partner can't sign in.");
    await resetToStartingPassword(req, p.user, env.defaultPasswords.customer);
    return p;
}

/** The signed-in partner's own page: their details, money history, profit by month and payments. */
export async function myPartnerPage(user) {
    const p = await Partner.findOne({ user: user._id }).lean();
    if (!p || (!p.isOwner && !p.loginEnabled)) throw notFound("No partner account is linked to you.");
    const [statement, history] = await Promise.all([partnerStatement(p._id), capitalHistory(p._id)]);
    return { ...statement, capital: history };
}

/* ─── Monthly calculation & distribution ─────────────────────────────────────────────────────── */

const finalOf = (period) => ProfitDistribution.findOne({ period, status: "final" }).lean();

/**
 * A month: its finalized distribution if there is one (figures frozen), otherwise a live calculation
 * with today's partners and reserve setting, and whether it can be finalized yet.
 */
export async function monthView(period, { reservePercent, now = new Date() } = {}) {
    await ensureOwner();
    const bounds = monthBounds(period);
    const final = await finalOf(period);
    const history = await ProfitDistribution.find({ period, status: "voided" }).sort({ voidedAt: -1 }).lean();
    if (final) return { period, finalized: true, distribution: toDistribution(final), voided: history.map(toDistribution) };
    const [figures, settings, partners] = await Promise.all([monthFigures(period), getSettings(), Partner.find({ isActive: true }).sort({ shareBp: -1, name: 1 }).lean()]);
    const rule = reservePercent !== undefined ? { type: "percent", value: toBp(reservePercent, "reservePercent") } : reserveRule(settings);
    const reserve = reserveFor(figures.netProfit, rule);
    const distributable = Math.max(0, figures.netProfit - reserve);
    const sumBp = partners.reduce((s, p) => s + p.shareBp, 0);
    const rows = allocate(distributable, partners.filter((p) => p.shareBp > 0).map((p) => ({ partner: p._id, partnerName: p.name, shareBp: p.shareBp, paid: 0 })));
    const problems = [];
    if (bounds.to >= now) problems.push("monthNotEnded");
    if (!partners.length) problems.push("noPartners");
    else if (sumBp !== FULL) problems.push("sharesNot100");
    return {
        period,
        finalized: false,
        monthEnded: bounds.to < now,
        defaultReservePercent: bpToPercent(settings.reservePercentBp ?? 0),
        canFinalize: problems.length === 0,
        problems,
        totalShare: bpToPercent(sumBp),
        preview: {
            figures: toFigures(figures),
            reserve: { type: rule.type, value: rule.type === "percent" ? bpToPercent(rule.value) : m(rule.value), amount: m(reserve) },
            distributable: m(distributable),
            allocations: rows.map(toAllocation),
        },
        voided: history.map(toDistribution),
    };
}

/** Freeze a finished month: figures, reserve and each partner's amount. Only once per month. */
export async function finalizeMonth(req, period, { reservePercent, note = "", now = new Date() } = {}) {
    const bounds = monthBounds(period);
    await ensureOwner();
    if (bounds.to >= now) throw badRequest("A month can only be finalized after it has ended.");
    if (await finalOf(period)) throw conflict("This month's profit has already been finalized.");
    const [figures, settings, partners] = await Promise.all([monthFigures(period), getSettings(), Partner.find({ isActive: true }).sort({ shareBp: -1, name: 1 }).lean()]);
    const sumBp = partners.reduce((s, p) => s + p.shareBp, 0);
    if (!partners.length) throw badRequest("Add the partners first.");
    if (sumBp !== FULL) throw new AppError(400, "SHARES_NOT_100", `The partners' shares add up to ${bpToPercent(sumBp)}%. They must add up to 100% before profit can be distributed.`);
    const rule = reservePercent !== undefined ? { type: "percent", value: toBp(reservePercent, "reservePercent") } : reserveRule(settings);
    const reserve = reserveFor(figures.netProfit, rule);
    const distributable = Math.max(0, figures.netProfit - reserve);
    const allocations = allocate(distributable, partners.filter((p) => p.shareBp > 0).map((p) => ({ partner: p._id, partnerName: p.name, shareBp: p.shareBp, paid: 0 })));
    const voidedBefore = await ProfitDistribution.countDocuments({ period, status: "voided" });
    const actor = actorOf(req);
    try {
        const d = await inTransaction(async (session) => {
            const [doc] = await ProfitDistribution.create(
                [
                    {
                        number: `PD-${period}${voidedBefore ? `-${voidedBefore + 1}` : ""}`,
                        period,
                        year: bounds.year,
                        month: bounds.month,
                        from: bounds.from,
                        to: bounds.to,
                        figures,
                        reserve: { type: rule.type, value: rule.value, amount: reserve },
                        distributable,
                        allocations,
                        note,
                        auto: !req,
                        finalizedBy: actor.by,
                        finalizedByName: actor.byName,
                        finalizedAt: now,
                    },
                ],
                { session }
            );
            await event(req, "distribution.finalized", { distribution: doc._id, period, details: { netProfit: m(figures.netProfit), reserve: m(reserve), distributable: m(distributable), allocations: allocations.map((a) => ({ name: a.partnerName, share: bpToPercent(a.shareBp), amount: m(a.amount) })) } }, session);
            return doc.toObject();
        });
        await auditIf(req, "partnerships.finalize", { period, netProfit: m(figures.netProfit), reserve: m(reserve), distributable: m(distributable) });
        return d;
    } catch (err) {
        if (err?.code === 11000) throw conflict("This month's profit has already been finalized.");
        throw err;
    }
}

/** Undo a wrong finalization — only while nothing has been paid. It stays in the history as voided. */
export async function voidDistribution(req, distributionId, reason) {
    const d = await ProfitDistribution.findById(distributionId).lean();
    if (!d) throw notFound("Distribution not found");
    if (d.status !== "final") throw conflict("This distribution was already voided.");
    if (d.allocations.some((a) => a.paid > 0)) throw conflict("Partners have already been paid from this month. Void those payments first.");
    const after = await inTransaction(async (session) => {
        const doc = await ProfitDistribution.findOneAndUpdate({ _id: d._id, status: "final", "allocations.paid": { $not: { $gt: 0 } } }, { $set: { status: "voided", voidedAt: new Date(), voidedByName: displayName(req.user), voidReason: reason } }, { session, returnDocument: "after" }).lean();
        if (!doc) throw conflict("This distribution changed meanwhile. Reload and try again.");
        await event(req, "distribution.voided", { distribution: doc._id, period: doc.period, details: { number: doc.number, reason } }, session);
        return doc;
    });
    await audit(req, "partnerships.void", { meta: { period: d.period, number: d.number, reason } });
    return after;
}

export async function listDistributions({ year, partnerId, includeVoided = false }) {
    const q = { ...(includeVoided ? {} : { status: "final" }), ...(year ? { year } : {}), ...(partnerId ? { "allocations.partner": oid(partnerId) } : {}) };
    return (await ProfitDistribution.find(q).sort({ period: -1, finalizedAt: -1 }).lean()).map(toDistribution);
}

export async function getDistribution(distributionId) {
    const d = await ProfitDistribution.findById(distributionId).lean();
    if (!d) throw notFound("Distribution not found");
    const payments = await PartnerPayment.find({ distribution: d._id }).sort({ paidAt: 1, _id: 1 }).lean();
    return { distribution: toDistribution(d), payments: payments.map(toPayment) };
}

/* ─── Payments ───────────────────────────────────────────────────────────────────────────────── */

/** Pay a partner (part of) their profit for one month. Never more than what is still owed for that month. */
export async function recordPayment(req, distributionId, input) {
    if (input.idempotencyKey) {
        const prior = await PartnerPayment.findOne({ createdBy: req.user._id, idempotencyKey: input.idempotencyKey }).lean();
        if (prior) return { payment: prior, replayed: true };
    }
    const amount = priceInput(input.amount, "amount", { emptyIsZero: false });
    if (amount <= 0) throw badRequest("Enter the amount", { fields: { amount: "Must be more than 0" } });
    await ensureCounter("partner_payment");
    try {
        const payment = await inTransaction(async (session) => {
            const d = await ProfitDistribution.findById(distributionId, null, { session });
            if (!d) throw notFound("Distribution not found");
            if (d.status !== "final") throw conflict("This distribution was voided.");
            const a = d.allocations.find((x) => String(x.partner) === String(input.partnerId));
            if (!a) throw badRequest("This partner has no profit for this month.");
            const left = a.amount - a.paid;
            if (amount > left) throw badRequest(`Only ${m(left)} is still owed to ${a.partnerName} for ${d.period}.`, { fields: { amount: `At most ${m(left)}` } });
            const paidAt = input.paidAt ? new Date(input.paidAt) : new Date();
            a.paid += amount;
            a.lastPaidAt = paidAt;
            await d.save({ session }); // the transaction makes two payments at once retry on the new amount
            const number = `PP-${String(await nextSequence("partner_payment", session)).padStart(6, "0")}`;
            const [p] = await PartnerPayment.create(
                [{ number, distribution: d._id, period: d.period, partner: a.partner, partnerName: a.partnerName, amount, method: input.method, paidAt, reference: input.reference ?? "", note: input.note ?? "", remainingAfter: a.amount - a.paid, createdBy: req.user._id, createdByName: displayName(req.user), idempotencyKey: input.idempotencyKey ?? null }],
                { session }
            );
            await event(req, "payment.recorded", { partner: a.partner, distribution: d._id, payment: p._id, period: d.period, details: { number, amount: m(amount), method: input.method, remaining: m(a.amount - a.paid) } }, session);
            return p.toObject();
        });
        await audit(req, "partnerships.pay", { meta: { payment: payment.number, partner: payment.partnerName, period: payment.period, amount: m(amount) } });
        return { payment, replayed: false };
    } catch (err) {
        if (err?.code === 11000 && input.idempotencyKey) {
            const prior = await PartnerPayment.findOne({ createdBy: req.user._id, idempotencyKey: input.idempotencyKey }).lean();
            if (prior) return { payment: prior, replayed: true };
        }
        throw err;
    }
}

/** A wrong payment: kept, marked void with a reason, and the amount is owed again. */
export async function voidPayment(req, paymentId, reason) {
    const after = await inTransaction(async (session) => {
        const p = await PartnerPayment.findOneAndUpdate({ _id: paymentId, voidedAt: null }, { $set: { voidedAt: new Date(), voidedByName: displayName(req.user), voidReason: reason } }, { session, returnDocument: "after" }).lean();
        if (!p) {
            if (!(await PartnerPayment.exists({ _id: paymentId }).session(session))) throw notFound("Payment not found");
            throw conflict("This payment was already voided.");
        }
        const d = await ProfitDistribution.findById(p.distribution, null, { session });
        const a = d.allocations.find((x) => String(x.partner) === String(p.partner));
        a.paid = Math.max(0, a.paid - p.amount);
        await d.save({ session });
        await event(req, "payment.voided", { partner: p.partner, distribution: p.distribution, payment: p._id, period: p.period, details: { number: p.number, amount: m(p.amount), reason } }, session);
        return p;
    });
    await audit(req, "partnerships.payment.void", { meta: { payment: after.number, reason } });
    return after;
}

export async function listPayments({ partnerId, distributionId, year, month, method, includeVoided = true }, { page = 1, limit = 25 } = {}) {
    const q = {
        ...(method ? { method } : {}),
        ...(partnerId ? { partner: partnerId } : {}),
        ...(distributionId ? { distribution: distributionId } : {}),
        ...(year ? { period: month ? `${year}-${String(month).padStart(2, "0")}` : { $regex: `^${year}-` } } : {}),
        ...(includeVoided ? {} : { voidedAt: null }),
    };
    const [items, total, [sum]] = await Promise.all([
        PartnerPayment.find(q).sort({ paidAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        PartnerPayment.countDocuments(q),
        PartnerPayment.aggregate([{ $match: { ...q, ...(q.partner ? { partner: oid(q.partner) } : {}), ...(q.distribution ? { distribution: oid(q.distribution) } : {}), voidedAt: null } }, { $group: { _id: null, total: { $sum: "$amount" } } }]),
    ]);
    return { items: items.map(toPayment), total, page, pages: Math.max(1, Math.ceil(total / limit)), totals: { amount: m(sum?.total) } };
}

export async function getPayment(paymentId) {
    const p = await PartnerPayment.findById(paymentId).lean();
    if (!p) throw notFound("Payment not found");
    const [partner, d] = await Promise.all([Partner.findById(p.partner).lean(), ProfitDistribution.findById(p.distribution).lean()]);
    const a = d?.allocations.find((x) => String(x.partner) === String(p.partner));
    return { payment: toPayment(p), partner: partner ? toPartner(partner) : null, allocation: a ? toAllocation(a) : null, distribution: d ? { id: id(d._id), number: d.number, period: d.period, distributable: m(d.distributable), netProfit: m(d.figures.netProfit) } : null };
}

/* ─── Statements, dashboard & reports ────────────────────────────────────────────────────────── */

/** One partner: every month's share of profit, what was paid and what is still owed; their payments. */
export async function partnerStatement(partnerId, { year } = {}) {
    const p = await Partner.findById(partnerId).lean();
    if (!p) throw notFound("Partner not found");
    const q = { status: "final", "allocations.partner": p._id, ...(year ? { year } : {}) };
    const [dists, payments] = await Promise.all([ProfitDistribution.find(q).sort({ period: 1 }).lean(), PartnerPayment.find({ partner: p._id, ...(year ? { period: { $regex: `^${year}-` } } : {}) }).sort({ paidAt: 1, _id: 1 }).lean()]);
    const rows = dists.map((d) => {
        const a = d.allocations.find((x) => String(x.partner) === String(p._id));
        return { distribution: { id: id(d._id), number: d.number }, period: d.period, netProfit: m(d.figures.netProfit), reserve: m(d.reserve.amount), distributable: m(d.distributable), ...toAllocation(a) };
    });
    const sum = (k) => dists.reduce((s, d) => s + (d.allocations.find((x) => String(x.partner) === String(p._id))?.[k] ?? 0), 0);
    const allocated = sum("amount");
    const paid = sum("paid");
    return { partner: toPartner(p), year: year ?? null, rows, payments: payments.map(toPayment), totals: { allocated: m(allocated), paid: m(paid), outstanding: m(allocated - paid) } };
}

export async function summary({ year, now = new Date() } = {}) {
    await ensureOwner();
    const period = periodOf(now);
    const last = previousPeriod(now);
    const match = { status: "final", ...(year ? { year } : {}) };
    const [partners, [t], current, lastFinal, settings] = await Promise.all([
        Partner.find({}, { isActive: 1, shareBp: 1 }).lean(),
        ProfitDistribution.aggregate([{ $match: match }, { $project: { reserve: "$reserve.amount", distributable: 1, netProfit: "$figures.netProfit", allocated: { $sum: "$allocations.amount" }, paid: { $sum: "$allocations.paid" } } }, { $group: { _id: null, months: { $sum: 1 }, netProfit: { $sum: "$netProfit" }, reserve: { $sum: "$reserve" }, distributable: { $sum: "$distributable" }, allocated: { $sum: "$allocated" }, paid: { $sum: "$paid" } } }]),
        monthFigures(period),
        finalOf(last),
        getSettings(),
    ]);
    const active = partners.filter((p) => p.isActive);
    const activeBp = active.reduce((s, p) => s + p.shareBp, 0);
    const reserve = reserveFor(current.netProfit, reserveRule(settings));
    return {
        year: year ?? null,
        partners: { active: active.length, inactive: partners.length - active.length, totalShare: bpToPercent(activeBp), sharesComplete: activeBp === FULL },
        currentMonth: { period, ...toFigures(current), reserve: m(reserve), distributable: m(Math.max(0, current.netProfit - reserve)) },
        lastMonth: { period: last, finalized: Boolean(lastFinal), id: lastFinal ? id(lastFinal._id) : null },
        totals: { months: t?.months ?? 0, netProfit: m(t?.netProfit), reserve: m(t?.reserve), distributable: m(t?.distributable), allocated: m(t?.allocated), paid: m(t?.paid), outstanding: m((t?.allocated ?? 0) - (t?.paid ?? 0)) },
        settings: toSettings(settings),
    };
}

/** A year month by month (finalized figures), and each partner's totals for that year. */
export async function yearlyReport({ year, partnerId }) {
    const dists = await ProfitDistribution.find({ status: "final", year, ...(partnerId ? { "allocations.partner": oid(partnerId) } : {}) }).sort({ month: 1 }).lean();
    const byMonth = new Map(dists.map((d) => [d.month, d]));
    const pick = (d) => (partnerId ? d.allocations.filter((a) => String(a.partner) === String(partnerId)) : d.allocations);
    const months = Array.from({ length: 12 }, (_, i) => {
        const d = byMonth.get(i + 1);
        const period = `${year}-${String(i + 1).padStart(2, "0")}`;
        if (!d) return { period, finalized: false };
        const al = pick(d);
        const allocated = al.reduce((s, a) => s + a.amount, 0);
        const paid = al.reduce((s, a) => s + a.paid, 0);
        return { period, finalized: true, id: id(d._id), netProfit: m(d.figures.netProfit), reserve: m(d.reserve.amount), distributable: m(d.distributable), allocated: m(allocated), paid: m(paid), outstanding: m(allocated - paid) };
    });
    const per = new Map();
    for (const d of dists) {
        for (const a of pick(d)) {
            const r = per.get(String(a.partner)) ?? { partner: { id: String(a.partner), name: a.partnerName }, allocated: 0, paid: 0, months: 0 };
            r.allocated += a.amount;
            r.paid += a.paid;
            r.months += 1;
            per.set(String(a.partner), r);
        }
    }
    const sum = (k) => dists.reduce((s, d) => s + (k === "allocated" || k === "paid" ? pick(d).reduce((x, a) => x + (k === "allocated" ? a.amount : a.paid), 0) : k === "reserve" ? d.reserve.amount : k === "netProfit" ? d.figures.netProfit : d.distributable), 0);
    return {
        year,
        months,
        partners: [...per.values()].map((r) => ({ ...r, allocated: m(r.allocated), paid: m(r.paid), outstanding: m(r.allocated - r.paid) })).sort((a, b) => b.allocated - a.allocated),
        totals: { months: dists.length, netProfit: m(sum("netProfit")), reserve: m(sum("reserve")), distributable: m(sum("distributable")), allocated: m(sum("allocated")), paid: m(sum("paid")), outstanding: m(sum("allocated") - sum("paid")) },
    };
}

/* ─── Automatic finalization ─────────────────────────────────────────────────────────────────── */

/**
 * When "finalize automatically" is on: once a month has ended, finalize it with the saved reserve
 * setting, and tell the admins. Skipped (and reported) when the shares don't add up to 100%.
 */
export async function autoFinalizeLastMonth(now = new Date()) {
    const settings = await getSettings();
    if (!settings.autoFinalize) return { finalized: false, reason: "off" };
    const period = previousPeriod(now);
    if (await finalOf(period)) return { finalized: false, reason: "done" };
    const admins = (await User.find({ status: "active", role: { $in: ["super_admin", "admin"] } }).select("_id").lean()).map((u) => u._id);
    const tell = (payload) => Promise.all(admins.map((u) => notify(u, { category: "partnerships", ...payload }).catch((err) => logger.warn("Partnership notification failed", { err }))));
    try {
        const d = await finalizeMonth(null, period, { now });
        await tell({ title: `Profit for ${period} was distributed automatically`, body: `Distributable profit: ${m(d.distributable)}`, link: `/partnerships/distributions/${d._id}`, level: "success" });
        return { finalized: true, period };
    } catch (err) {
        if (err?.status === 409) return { finalized: false, reason: "done" };
        if (err?.code === "SHARES_NOT_100" || err?.status === 400) {
            // Say so once a day at most: the hourly check would repeat it otherwise.
            if (now.getHours() === 9) await tell({ title: `Profit for ${period} could not be distributed automatically`, body: err.message, link: "/partnerships/settings", level: "warning" });
            return { finalized: false, reason: err.message };
        }
        throw err;
    }
}

export function startAutoFinalizeScheduler() {
    const tick = () => autoFinalizeLastMonth().catch((err) => logger.error("Automatic profit distribution failed", { err }));
    setTimeout(tick, 45_000).unref();
    setInterval(tick, 3_600_000).unref();
}

