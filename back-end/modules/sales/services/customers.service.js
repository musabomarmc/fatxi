import { AppError, badRequest, notFound } from "../../../utils/AppError.js";
import { can } from "../../../config/permissions.js";
import { audit } from "../../../services/audit.service.js";
import { normalizeName, similarity } from "../../products/lib/names.js";
import { displayName, escapeRegex } from "../../products/services/common.js";
import { Customer } from "../models.js";
import { guardSystemCustomer } from "./system.js";
import { activity, recordActivity } from "./rules.service.js";
import { syncCustomerUser } from "./portal.service.js";
import { env } from "../../../config/env.js";
import { CUSTOMER_ROLE } from "../../../config/permissions.js";
import { User } from "../../../models/user.model.js";
import { hashPassword } from "../../../services/password.service.js";
import { revokeAllSessions } from "../../../services/session.service.js";
import { resetToStartingPassword } from "../../../services/account.service.js";

/**
 * Customer records — people who buy from the store. A customer is a business record; they can
 * sign in ONLY if staff switch it on and give them an email (setCustomerLogin below).
 */

export const phoneDigits = (phone) => String(phone ?? "").replace(/\D/g, "");
const cleanName = (s) => String(s ?? "").trim().replace(/\s+/g, " ");

/** Possible duplicates: same phone number, same name, or a very similar name. */
export async function findSimilarCustomers({ name, phone }, { excludeId = null } = {}) {
    const normalized = normalizeName(name);
    const digits = phoneDigits(phone);
    const notSelf = excludeId ? { _id: { $ne: excludeId } } : {};
    const or = [];
    if (digits.length >= 6) or.push({ phoneDigits: digits });
    if (normalized) {
        const first = normalized.split(" ")[0];
        or.push({ normalizedName: normalized }, { normalizedName: { $regex: `^${escapeRegex(first.slice(0, 3))}` } });
    }
    if (!or.length) return [];
    const candidates = await Customer.find({ ...notSelf, $or: or }).select("name phone phoneDigits normalizedName isArchived").limit(200).lean();
    return candidates
        .map((c) => ({
            id: String(c._id),
            name: c.name,
            phone: c.phone,
            isArchived: c.isArchived,
            samePhone: digits.length >= 6 && c.phoneDigits === digits,
            score: normalized ? similarity(normalized, c.normalizedName) : 0,
        }))
        .filter((c) => c.samePhone || c.score >= 0.85)
        .sort((a, b) => Number(b.samePhone) - Number(a.samePhone) || b.score - a.score)
        .slice(0, 5)
        .map((c) => ({ ...c, score: Math.round(c.score * 100) / 100 }));
}

/**
 * Create a customer. If possible duplicates exist the request must confirm; a duplicate PHONE number
 * may only be confirmed by someone who can manage customer accounts (customers:manage).
 */
export async function createCustomer(req, input) {
    const name = cleanName(input.name);
    if (name.length < 2) throw badRequest("Enter the customer's name", { fields: { name: "Enter the customer's name" } });
    const similar = await findSimilarCustomers({ name, phone: input.phone });
    if (similar.length) {
        const phoneClash = similar.some((s) => s.samePhone);
        if (!input.confirmDuplicate) {
            throw new AppError(409, "SIMILAR_CUSTOMERS", phoneClash ? "A customer with this phone number already exists." : "A customer with a very similar name already exists.", { similar });
        }
        if (phoneClash && !can(req.user, "customers:manage")) {
            throw new AppError(403, "FORBIDDEN", "Only someone who manages customer accounts can create a second customer with the same phone number. Select the existing customer instead.", { similar });
        }
    }
    const customer = await Customer.create({
        name,
        normalizedName: normalizeName(name),
        phone: String(input.phone ?? "").trim(),
        phoneDigits: phoneDigits(input.phone),
        address: input.address ?? "",
        notes: input.notes ?? "",
        createdBy: req.user._id,
        createdByName: displayName(req.user),
    });
    await audit(req, "customers.create", { meta: { customer: String(customer._id), name, duplicateConfirmed: Boolean(similar.length) } });
    return customer;
}

/** Contact details only — financial fields can never be changed here. */
export async function updateCustomer(req, customerId, input) {
    const c = await Customer.findById(customerId);
    if (!c) throw notFound("Customer not found");
    const before = { name: c.name, phone: c.phone, address: c.address, notes: c.notes };
    if (input.name !== undefined && cleanName(input.name) !== c.name) guardSystemCustomer(c, "rename");
    if (input.name !== undefined) {
        const name = cleanName(input.name);
        if (name.length < 2) throw badRequest("Enter the customer's name", { fields: { name: "Enter the customer's name" } });
        c.name = name;
        c.normalizedName = normalizeName(name);
    }
    if (input.phone !== undefined) {
        const digits = phoneDigits(input.phone);
        if (digits.length >= 6 && digits !== c.phoneDigits) {
            const clash = await Customer.findOne({ phoneDigits: digits, _id: { $ne: c._id } }).select("name").lean();
            if (clash && !(input.confirmDuplicate && can(req.user, "customers:manage"))) {
                throw new AppError(409, "SIMILAR_CUSTOMERS", `“${clash.name}” already has this phone number.`, { similar: [{ id: String(clash._id), name: clash.name, samePhone: true }] });
            }
        }
        c.phone = String(input.phone).trim();
        c.phoneDigits = digits;
    }
    if (input.address !== undefined) c.address = input.address;
    if (input.notes !== undefined) c.notes = input.notes;
    await c.save();
    const changed = Object.keys(before).filter((k) => before[k] !== c[k]);
    await recordActivity(changed.map((k) => activity(req, c._id, "details.change", { field: k, previousValue: before[k], newValue: c[k] })));
    await audit(req, "customers.update", { meta: { customer: String(c._id), before, after: { name: c.name, phone: c.phone, address: c.address, notes: c.notes } } });
    return c;
}

/** Search / filter / sort customers. Money filters are only applied for people who may see debts. */
export function customerQuery({ search = "", status = "all", includeArchived = false }) {
    const q = includeArchived ? {} : { isArchived: false };
    const s = search.trim();
    if (s) {
        const digits = phoneDigits(s);
        // Phone numbers match however they are written: 0617…, 617… or +252 617… (country code and
        // leading 0 are ignored when there are enough digits to be a real number).
        const core = digits.length >= 4 ? digits.replace(/^252/, "").replace(/^0/, "") : digits;
        q.$or = [{ normalizedName: { $regex: escapeRegex(normalizeName(s)) } }, ...(digits.length >= 3 ? [{ phoneDigits: { $regex: escapeRegex(core) } }] : [])];
    }
    if (status === "debt") q.balance = { $gt: 0 };
    if (status === "credit") q.wallet = { $gt: 0 };
    if (status === "paid") Object.assign(q, { balance: { $lte: 0 }, salesCount: { $gt: 0 } });
    return q;
}

/* ─── Optional sign-in for a customer ──────────────────────────────────────────────────── */

const splitName = (full) => {
    const parts = cleanName(full).split(" ");
    return { firstName: parts[0].slice(0, 60), lastName: parts.slice(1).join(" ").slice(0, 60) };
};

/**
 * Let a customer sign in (enabled + email) or stop them (enabled false).
 *   - first time: creates a CUSTOMER account with the starting password; they choose their own at first sign-in
 *   - again later: re-activates the same account (and updates its email if it changed)
 *   - off: the account is disabled and signed out everywhere; the customer record is untouched
 * Without an email, a customer can never sign in.
 */
export async function setCustomerLogin(req, customerId, { enabled, email }) {
    const customer = await Customer.findById(customerId);
    if (!customer) throw notFound("Customer not found");
    if (enabled) guardSystemCustomer(customer, "login");
    const clean = String(email ?? customer.email ?? "").trim().toLowerCase();
    let user = customer.user ? await User.findById(customer.user) : null;

    if (!enabled) {
        if (user && user.status !== "disabled") {
            user.status = "disabled";
            await user.save();
            await revokeAllSessions(user._id, "customer_login_disabled");
        }
        customer.loginEnabled = false;
        await customer.save();
        await audit(req, "customers.login.disable", { meta: { customer: String(customer._id) } });
        return customer;
    }

    if (!clean) throw badRequest("Enter the customer's email to let them sign in", { fields: { email: "Required to sign in" } });
    const taken = await User.findOne({ email: clean, ...(user ? { _id: { $ne: user._id } } : {}) }).lean();
    if (taken) throw new AppError(409, "EMAIL_TAKEN", "Another account already uses this email.", { fields: { email: "Already used by another account" } });

    if (!user) {
        user = await User.create({
            ...splitName(customer.name),
            email: clean,
            phone: customer.phone ?? "",
            role: CUSTOMER_ROLE,
            password: await hashPassword(env.defaultPasswords.customer),
            passwordSet: true,
            mustChangePassword: true,
            emailVerified: true,
            emailVerifiedAt: new Date(),
            invitedBy: req.user._id,
        });
        await audit(req, "customers.login.enable", { user: user._id, meta: { customer: String(customer._id), created: true } });
    } else {
        user.email = clean;
        user.status = "active";
        user.emailVerified = true;
        await user.save();
        await audit(req, "customers.login.enable", { user: user._id, meta: { customer: String(customer._id), created: false } });
    }
    customer.user = user._id;
    customer.email = clean;
    customer.loginEnabled = true;
    await customer.save();
    await syncCustomerUser(customer.toObject()); // what they may see once signed in
    return customer;
}

/** Back to the starting password (e.g. the customer forgot theirs). They choose a new one at sign-in. */
export async function resetCustomerPassword(req, customerId) {
    const customer = await Customer.findById(customerId).lean();
    if (!customer?.user || !customer.loginEnabled) throw badRequest("This customer can't sign in.");
    await resetToStartingPassword(req, customer.user, env.defaultPasswords.customer);
    return customer;
}
