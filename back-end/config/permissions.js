import { allPermissions, permissionsForRole, registerPermissions } from "../core/registry.js";

/**
 * Roles and permissions.
 *
 *   super_admin  full control; created only from the server CLI (npm run set-role)
 *   admin        manages employees and business operations; created by a super admin
 *   employee     only what an administrator grants individually; created by an admin
 *   customer     public sign-up; customer-facing features only
 *   partner      a business partner (partnerships module): sees only their own profit page;
 *                created from the partner record, never assigned from the Users page
 *
 * Permission format: "resource:action". The server is the source of truth: the client only
 * receives the resolved list to decide what to *show*; every endpoint re-checks.
 */
export const ROLES = ["super_admin", "admin", "employee", "customer", "partner"];
/** Public registration (and Google sign-up) always creates this role. Never taken from input. */
export const DEFAULT_ROLE = "customer";
export const SUPER_ADMIN_ROLE = "super_admin";
export const ADMIN_ROLE = "admin";
export const EMPLOYEE_ROLE = "employee";
export const CUSTOMER_ROLE = "customer";
export const PARTNER_ROLE = "partner";
export const ACCOUNT_STATUSES = ["active", "suspended", "disabled"];

/** Authority rank. You can only manage accounts — and assign roles — strictly below your own. */
export const ROLE_RANK = { super_admin: 3, admin: 2, employee: 1, customer: 0, partner: 0 };
export const rankOf = (role) => ROLE_RANK[role] ?? -1;

/** Roles that may receive individually granted (module) permissions. */
export const GRANTABLE_ROLES = [EMPLOYEE_ROLE];

registerPermissions({
    admin: ["users:view", "users:manage", "users:invite", "audit:view", "system:view", "files:read-any"],
    super_admin: ["users:manage-admins", "system:backup"], // backups hold everything, incl. password hashes
});

export function permissionsFor(user) {
    // The super admin holds every permission any role or module defines.
    if (user?.role === SUPER_ADMIN_ROLE) return allPermissions();
    // Employees get their granted permissions; customers only ever get customer-portal ones ("portal:…").
    const extras = GRANTABLE_ROLES.includes(user?.role) ? user?.permissions ?? [] : user?.role === CUSTOMER_ROLE ? (user?.permissions ?? []).filter((p) => String(p).startsWith("portal:")) : [];
    return [...new Set([...permissionsForRole(user?.role), ...extras])];
}

export const can = (user, permission) => permissionsFor(user).includes(permission);

/**
 * Can `actor` manage `target`'s account (status, role, verification emails)?
 * Never yourself, never someone at or above your rank. Super admins are never manageable
 * through the API (only the server CLI) — that protects the highest authority from takeover.
 */
export function canManageAccount(actor, target) {
    if (!actor || !target || String(actor._id) === String(target._id)) return false;
    if (target.role === SUPER_ADMIN_ROLE) return false;
    return rankOf(actor.role) > rankOf(target.role) && can(actor, "users:manage");
}

/** Roles `actor` may assign (or invite with): strictly below their own rank, never super_admin. */
export function assignableRoles(actor) {
    if (!can(actor, "users:manage")) return [];
    return ROLES.filter((r) => r !== SUPER_ADMIN_ROLE && r !== PARTNER_ROLE && rankOf(r) < rankOf(actor.role));
}
