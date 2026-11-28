import { Router } from "express";
import { z } from "zod";
import { AuditLog } from "../models/auditLog.model.js";
import { ROLES, User } from "../models/user.model.js";
import { ACCOUNT_STATUSES, SUPER_ADMIN_ROLE, assignableRoles, can, canManageAccount } from "../config/permissions.js";
import { requireAuth, requirePermission, requireRecentAuth } from "../middleware/auth.js";
import { limits } from "../middleware/security.js";
import { fields, validate } from "../middleware/validate.js";
import { auditLabel, permissionsForRole } from "../core/registry.js";
import { INVITABLE_ROLES, applyStatus, inviteAccount, resendAccountEmail } from "../services/account.service.js";
import { audit } from "../services/audit.service.js";
import { notifyLater } from "../services/notification.service.js";
import { revokeAllSessions, revokeSession } from "../services/session.service.js";
import { securityOverview } from "../services/security.service.js";
import { Session } from "../models/session.model.js";
import { toAdminUser } from "../services/user.serializer.js";
import { AppError, forbidden, notFound } from "../utils/AppError.js";

const router = Router();
router.use(requireAuth);
const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const pageQuery = {
    page: z.coerce.number().int().min(1).max(1000).default(1),
    limit: z.coerce.number().int().min(5).max(100).default(10),
};

/* Roles ------------------------------------------------------------------------------------ */

/**
 * Configured roles with their resolved permissions, plus what THIS administrator may do:
 * which roles they can assign and which they can invite (strictly below their own rank).
 */
router.get("/roles", requirePermission("users:view"), (req, res) => {
    ok(res, {
        roles: ROLES.map((role) => ({ role, permissions: role === SUPER_ADMIN_ROLE ? ["*"] : permissionsForRole(role) })),
        assignable: assignableRoles(req.user),
        invitable: assignableRoles(req.user).filter((r) => INVITABLE_ROLES.includes(r) && can(req.user, "users:invite")),
        statuses: ACCOUNT_STATUSES,
    });
});

/* Users ------------------------------------------------------------------------------------ */

const withAbilities = (actor) => (u) => ({ ...toAdminUser(u), manageable: canManageAccount(actor, u) });

router.get(
    "/users",
    requirePermission("users:view"),
    validate({
        query: z.object({
            ...pageQuery,
            search: z.string().trim().max(100).default(""),
            role: z.enum(["all", ...ROLES]).default("all"),
            status: z.enum(["all", ...ACCOUNT_STATUSES]).default("all"),
            verified: z.enum(["all", "true", "false"]).default("all"),
            sort: z.enum(["createdAt", "-createdAt", "lastLoginAt", "-lastLoginAt", "email", "-email"]).default("-createdAt"),
        }),
    }),
    async (req, res) => {
        const { page, limit, search, role, status, verified, sort } = req.valid.query;
        const q = {};
        if (search) {
            const rx = new RegExp(escapeRegex(search), "i");
            q.$or = [{ email: rx }, { firstName: rx }, { lastName: rx }, { username: rx }];
        }
        if (role !== "all") q.role = role;
        if (status !== "all") q.status = status;
        if (verified !== "all") q.emailVerified = verified === "true";
        const sortField = sort.replace("-", "");
        const [items, total] = await Promise.all([
            User.find(q).sort({ [sortField]: sort.startsWith("-") ? -1 : 1, _id: 1 }).skip((page - 1) * limit).limit(limit).lean(),
            User.countDocuments(q),
        ]);
        ok(res, { items: items.map(withAbilities(req.user)), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
    }
);

/**
 * Invite a staff account. Admins can invite employees; the super admin can invite admins and
 * employees. Super admins can never be created here (server CLI only). The invitee confirms their
 * email and chooses their own password from the invitation link.
 */
router.post(
    "/users",
    requirePermission("users:invite"),
    limits.write,
    validate({ body: z.object({ firstName: fields.name, lastName: fields.name, email: fields.email, role: z.enum(ROLES) }) }),
    async (req, res) => {
        const user = await inviteAccount(req, req.valid.body);
        ok(res, { user: withAbilities(req.user)(user) }, 201);
    }
);

const loadManageable = async (req) => {
    const target = await User.findById(req.valid.params.id);
    if (!target) throw notFound("User not found");
    if (String(target._id) === String(req.user._id)) throw new AppError(403, "SELF_CHANGE", "You can't change your own account here.");
    if (!canManageAccount(req.user, target)) {
        await audit(req, "admin.user.update", { user: target._id, actor: req.user._id, success: false, meta: { reason: "insufficient_rank", targetRole: target.role } });
        throw forbidden(target.role === SUPER_ADMIN_ROLE ? "Super administrator accounts can't be changed here." : "You can only manage accounts below your own role.");
    }
    return target;
};

/** Change role and/or status. Every change is checked against the actor's authority. */
router.patch(
    "/users/:id",
    requirePermission("users:manage"),
    requireRecentAuth,
    validate({
        params: z.object({ id: fields.objectId }),
        body: z.object({ role: z.enum(ROLES).optional(), status: z.enum(ACCOUNT_STATUSES).optional() }).refine((b) => b.role || b.status, "Nothing to update"),
    }),
    async (req, res) => {
        const target = await loadManageable(req);
        const { role, status } = req.valid.body;
        if (role && role !== target.role && !assignableRoles(req.user).includes(role)) {
            await audit(req, "admin.user.update", { user: target._id, actor: req.user._id, success: false, meta: { reason: "role_not_assignable", role } });
            throw forbidden(role === SUPER_ADMIN_ROLE ? "The super administrator role can't be assigned here." : "You can't assign that role.");
        }
        const changes = {};
        if (role && role !== target.role) {
            changes.role = { from: target.role, to: role };
            target.role = role;
            // Individually granted permissions only apply to employees; drop them on any other role.
            if (role !== "employee") target.permissions = [];
            await target.save();
            await revokeAllSessions(target._id, "role_change"); // fresh sign-in under the new role
        }
        if (status && status !== target.status) {
            changes.status = { from: target.status, to: status };
            await applyStatus(target, status);
        }
        if (Object.keys(changes).length) {
            await audit(req, "admin.user.update", { user: target._id, actor: req.user._id, meta: changes });
            if (changes.role) notifyLater(target._id, { category: "account", title: "Your role was updated", body: `You now have the ${changes.role.to.replace("_", " ")} role.`, link: "/" });
        }
        ok(res, { user: withAbilities(req.user)(target) });
    }
);

/** Resend the invitation (if not yet accepted) or a verification link. */
router.post("/users/:id/resend-verification", requirePermission("users:manage"), limits.write, validate({ params: z.object({ id: fields.objectId }) }), async (req, res) => {
    const target = await loadManageable(req);
    const user = await resendAccountEmail(req, target);
    ok(res, { user: withAbilities(req.user)(user) });
});

/* Audit log -------------------------------------------------------------------------------- */

router.get(
    "/audit",
    requirePermission("audit:view"),
    validate({ query: z.object({ ...pageQuery, action: z.string().max(60).default(""), success: z.enum(["all", "true", "false"]).default("all") }) }),
    async (req, res) => {
        const { page, limit, action, success } = req.valid.query;
        const q = {};
        if (action) q.action = { $regex: new RegExp(`^${escapeRegex(action)}`) };
        if (success !== "all") q.success = success === "true";
        const [items, total] = await Promise.all([
            AuditLog.find(q).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate("user", "firstName lastName email").lean(),
            AuditLog.countDocuments(q),
        ]);
        ok(res, {
            items: items.map((a) => ({
                id: String(a._id),
                action: a.action,
                label: auditLabel(a.action),
                success: a.success,
                user: a.user ? { id: String(a.user._id), name: `${a.user.firstName} ${a.user.lastName}`, email: a.user.email } : null,
                device: a.device?.label ?? null,
                ip: a.ip,
                meta: a.meta ?? null,
                createdAt: a.createdAt,
            })),
            total,
            page,
            pages: Math.max(1, Math.ceil(total / limit)),
        });
    }
);

/* Security ---------------------------------------------------------------------------------- */

/** Security dashboard: accounts, sessions, sign-ins, alerts, backups and a configuration checklist. */
router.get("/security", requirePermission("audit:view"), async (req, res) => {
    ok(res, await securityOverview());
});

/**
 * End someone else's session (e.g. a suspicious one). Needs a fresh password, and the same authority
 * rule as account management: never a session of someone at or above your own role.
 */
router.post("/sessions/:id/revoke", requirePermission("users:manage"), requireRecentAuth, validate({ params: z.object({ id: fields.objectId }) }), async (req, res) => {
    const session = await Session.findById(req.valid.params.id).lean();
    if (!session || session.revokedAt) throw notFound("Session not found or already ended");
    const target = await User.findById(session.user);
    if (!target) throw notFound("Session not found or already ended");
    if (String(target._id) !== String(req.user._id) && !canManageAccount(req.user, target)) throw forbidden("You can only end sessions of accounts below your own role.");
    await revokeSession({ _id: session._id }, "admin_revoked");
    await audit(req, "admin.session.revoke", { user: target._id, actor: req.user._id, meta: { session: String(session._id), device: session.device?.label ?? null, ip: session.ip ?? null } });
    notifyLater(target._id, { category: "security", level: "warning", title: "A session was signed out", body: `An administrator signed out ${session.device?.label ?? "a device"} from your account.`, link: "/settings/security" });
    ok(res, { revoked: String(session._id) });
});

export default router;
