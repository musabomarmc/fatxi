import { Router } from "express";
import { z } from "zod";
import { EMPLOYEE_ROLE, canManageAccount } from "../../../config/permissions.js";
import { inviteAccount, resetToStartingPassword } from "../../../services/account.service.js";
import { env } from "../../../config/env.js";
import { requireAuth, requireRecentAuth } from "../../../middleware/auth.js";
import { fields, validate } from "../../../middleware/validate.js";
import { User } from "../../../models/user.model.js";
import { audit } from "../../../services/audit.service.js";
import { notifyLater } from "../../../services/notification.service.js";
import { AppError, badRequest, notFound } from "../../../utils/AppError.js";
import { PERMISSION_GROUPS, grantable } from "../permissions.js";
import { RoleTemplate, ensureBuiltIns } from "../roleTemplates.js";

/** A list of grantable permission ids (checked at request time, so other modules' groups count). */
const permissionList = () =>
    z
        .array(z.string().max(60))
        .max(200)
        .refine((list) => list.every((p) => grantable().includes(p)), "Contains a permission that can't be granted");
import { allow } from "../services/authz.js";
import { displayName, escapeRegex, inTransaction, ok, recordActivity } from "../services/common.js";
import { activitySummary, listActivity } from "../services/query.service.js";
import { activityQuery, pageQuery } from "./schemas.js";

/**
 * /api/staff — Admin-only employee management: accounts, individual permissions and activity.
 * Employees are accounts with the "employee" role; they start with only the permissions chosen at
 * invitation. Customers, admins and super admins never receive individual permissions here.
 * Suspending/reactivating uses the core endpoint PATCH /api/admin/users/:id.
 */
const router = Router();
router.use(requireAuth);

const grantedOf = (user) => (user.permissions ?? []).filter((p) => grantable().includes(p)).sort();
const toEmployee = (u) => ({
    id: String(u._id),
    fullName: displayName(u),
    email: u.email,
    role: u.role,
    status: u.status,
    emailVerified: Boolean(u.emailVerified),
    invitationPending: u.passwordSet === false && !u.emailVerified && Boolean(u.invitedBy),
    mustChangePassword: Boolean(u.mustChangePassword), // still on the starting password
    permissions: u.role === EMPLOYEE_ROLE ? grantedOf(u) : u.role === "customer" ? [] : grantable(),
    lastLoginAt: u.lastLoginAt ?? null,
    createdAt: u.createdAt,
});

router.get("/catalog", allow("staff:manage"), (req, res) => {
    ok(res, { groups: PERMISSION_GROUPS });
});

/* ─── Role templates (job roles): named permission sets applied to employees in one step ─────────── */

const toTemplate = (t) => ({ id: String(t._id), name: t.name, description: t.description, permissions: (t.permissions ?? []).filter((p) => grantable().includes(p)).sort(), builtIn: t.builtIn ?? null, updatedAt: t.updatedAt });
const templateBody = z.object({ name: z.string().trim().min(2, "Enter a name").max(60), description: z.string().trim().max(300).default(""), permissions: permissionList() });

router.get("/role-templates", allow("staff:manage"), async (req, res) => {
    await ensureBuiltIns();
    const list = await RoleTemplate.find().sort({ builtIn: -1, name: 1 }).lean();
    ok(res, { items: list.map(toTemplate) });
});

router.post("/role-templates", allow("staff:manage"), validate({ body: templateBody }), async (req, res) => {
    const { name, description, permissions } = req.valid.body;
    if (await RoleTemplate.exists({ normalizedName: name.toLowerCase() })) throw new AppError(409, "DUPLICATE_TEMPLATE", `“${name}” already exists.`, { fields: { name: "This name is taken" } });
    const t = await RoleTemplate.create({ name, normalizedName: name.toLowerCase(), description, permissions: [...new Set(permissions)], updatedByName: displayName(req.user) });
    await audit(req, "security.role-template.save", { meta: { template: name, permissions: t.permissions.length, created: true } });
    ok(res, { template: toTemplate(t) }, 201);
});

router.put("/role-templates/:id", allow("staff:manage"), validate({ params: z.object({ id: fields.objectId }), body: templateBody }), async (req, res) => {
    const t = await RoleTemplate.findById(req.valid.params.id);
    if (!t) throw notFound("Role template not found");
    const { name, description, permissions } = req.valid.body;
    if (await RoleTemplate.exists({ normalizedName: name.toLowerCase(), _id: { $ne: t._id } })) throw new AppError(409, "DUPLICATE_TEMPLATE", `“${name}” already exists.`, { fields: { name: "This name is taken" } });
    const before = { name: t.name, permissions: [...t.permissions] };
    Object.assign(t, { name, normalizedName: name.toLowerCase(), description, permissions: [...new Set(permissions)], updatedByName: displayName(req.user) });
    await t.save();
    const added = t.permissions.filter((p) => !before.permissions.includes(p));
    const removed = before.permissions.filter((p) => !t.permissions.includes(p));
    await audit(req, "security.role-template.save", { meta: { template: name, previousName: before.name, added, removed } });
    ok(res, { template: toTemplate(t) });
});

router.delete("/role-templates/:id", allow("staff:manage"), validate({ params: z.object({ id: fields.objectId }) }), async (req, res) => {
    const t = await RoleTemplate.findById(req.valid.params.id).lean();
    if (!t) throw notFound("Role template not found");
    if (t.builtIn) throw new AppError(409, "BUILT_IN_TEMPLATE", "Built-in templates can be edited but not deleted.");
    await RoleTemplate.deleteOne({ _id: t._id });
    await audit(req, "security.role-template.delete", { meta: { template: t.name } });
    ok(res, { deleted: String(t._id) });
});

router.get(
    "/employees",
    allow("staff:manage"),
    validate({ query: z.object({ ...pageQuery, search: z.string().trim().max(100).default(""), status: z.enum(["all", "active", "suspended", "disabled"]).default("all"), role: z.enum(["employee", "staff"]).default("employee") }) }),
    async (req, res) => {
        const { page, limit, search, status, role } = req.valid.query;
        const q = {};
        q.role = role === "employee" ? EMPLOYEE_ROLE : { $in: ["super_admin", "admin", "employee"] };
        if (status !== "all") q.status = status;
        if (search) {
            const rx = new RegExp(escapeRegex(search), "i");
            q.$or = [{ email: rx }, { firstName: rx }, { lastName: rx }];
        }
        const [items, total] = await Promise.all([User.find(q).sort({ firstName: 1, lastName: 1, _id: 1 }).skip((page - 1) * limit).limit(limit).lean(), User.countDocuments(q)]);
        ok(res, { items: items.map(toEmployee), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
    }
);

/**
 * Invite an employee (admins and the super admin). Uses the core invitation flow: the employee
 * receives an email, confirms their address and chooses their own password before signing in.
 */
router.post(
    "/employees",
    allow("staff:manage"),
    validate({
        body: z.object({
            firstName: fields.name,
            lastName: fields.name,
            email: fields.email,
            permissions: permissionList().optional(), // left out → every employee permission (the default)
        }),
    }),
    async (req, res) => {
        const user = await inviteAccount(req, { ...req.valid.body, role: EMPLOYEE_ROLE });
        await recordActivity(req, { action: "staff.employee.create", targetUser: user._id, targetUserName: displayName(user), newValue: { email: user.email, permissions: grantedOf(user) } });
        await audit(req, "products.staff.create", { user: user._id, actor: req.user._id });
        ok(res, { employee: toEmployee(user) }, 201);
    }
);

router.get("/employees/:id", allow("staff:manage"), validate({ params: z.object({ id: fields.objectId }) }), async (req, res) => {
    const user = await User.findById(req.valid.params.id).lean();
    if (!user) throw notFound("Employee not found");
    ok(res, { employee: toEmployee(user) });
});

/**
 * Replace an employee's module permissions. Rules:
 *  - only permissions from the catalogue (admin-only ones can never be granted);
 *  - nobody changes their own permissions; administrators always have everything;
 *  - permissions outside this module that the account already has are left untouched;
 *  - the change and the Admin who made it are recorded.
 */
router.put(
    "/employees/:id/permissions",
    allow("staff:manage"),
    requireRecentAuth,
    validate({ params: z.object({ id: fields.objectId }), body: z.object({ permissions: permissionList(), notes: z.string().trim().max(500).default(""), template: z.string().trim().max(60).optional() }) }),
    async (req, res) => {
        const { id } = req.valid.params;
        if (id === String(req.user._id)) throw new AppError(403, "SELF_PERMISSIONS", "You can't change your own permissions.");
        const result = await inTransaction(async (session) => {
            const target = await User.findById(id).session(session);
            if (!target) throw notFound("Employee not found");
            if (target.role !== EMPLOYEE_ROLE) throw badRequest(target.role === "customer" ? "Customers can't receive staff permissions. Change their role to employee first." : "Administrators always have every permission.");
            // Same authority rule as account management: never your own account, never someone at or above your role.
            if (!canManageAccount(req.user, target)) throw new AppError(403, "FORBIDDEN", "You can't change permissions for this account.");
            const before = grantedOf(target);
            const after = [...new Set(req.valid.body.permissions)].sort();
            const granted = after.filter((p) => !before.includes(p));
            const revoked = before.filter((p) => !after.includes(p));
            if (!granted.length && !revoked.length) return { target, before, after, granted, revoked };
            target.permissions = [...(target.permissions ?? []).filter((p) => !grantable().includes(p)), ...after];
            await target.save({ session });
            await recordActivity(
                req,
                { action: "staff.permissions.update", targetUser: target._id, targetUserName: displayName(target), previousValue: before, newValue: after, notes: req.valid.body.notes || `Granted: ${granted.join(", ") || "—"} · Revoked: ${revoked.join(", ") || "—"}` },
                { session }
            );
            return { target, before, after, granted, revoked };
        });
        if (result.granted.length || result.revoked.length) {
            await audit(req, "products.staff.permissions", { user: result.target._id, actor: req.user._id, meta: { granted: result.granted, revoked: result.revoked } });
            await audit(req, "security.permissions.change", { user: result.target._id, actor: req.user._id, meta: { employee: result.target.email, granted: result.granted, revoked: result.revoked, template: req.valid.body.template || null } });
            notifyLater(result.target._id, { category: "account", title: "Your permissions were updated", body: "An administrator changed what you can do in Products & Inventory.", link: "/products" });
        }
        ok(res, { employee: toEmployee(result.target), granted: result.granted, revoked: result.revoked });
    }
);

/** Back to the starting employee password (they forgot theirs); they choose a new one at sign-in. */
router.post("/employees/:id/reset-password", allow("staff:manage"), validate({ params: z.object({ id: fields.objectId }) }), async (req, res) => {
    const target = await User.findById(req.valid.params.id).lean();
    if (!target || target.role !== EMPLOYEE_ROLE) throw notFound("Employee not found");
    if (!canManageAccount(req.user, target)) throw new AppError(403, "FORBIDDEN", "You can't manage this account.");
    await resetToStartingPassword(req, target._id, env.defaultPasswords.employee);
    ok(res, { reset: true });
});

router.get("/employees/:id/permission-history", allow("staff:manage"), validate({ params: z.object({ id: fields.objectId }), query: z.object(pageQuery) }), async (req, res) => {
    const { page, limit } = req.valid.query;
    ok(res, await listActivity({ targetUserId: req.valid.params.id, action: "staff.permissions" }, { page, limit }));
});

/** Employee activity history (audit). Read-only — there are no endpoints to edit or delete it. */
router.get("/activity/summary", allow("staff:activity"), async (req, res) => ok(res, await activitySummary()));

router.get("/activity", allow("staff:activity"), validate({ query: activityQuery }), async (req, res) => {
    const { page, limit, ...filters } = req.valid.query;
    ok(res, await listActivity(filters, { page, limit }));
});

export default router;
