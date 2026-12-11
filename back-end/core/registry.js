// @ts-check
/**
 * Extension registry — the single place where the core and optional modules register
 * things that vary per project. Core code reads from here instead of hard-coding lists,
 * so adding a feature never requires editing the foundation.
 *
 *   registerNotificationCategory({ id, label, description, defaults, locked })
 *   registerAuditActions({ "orders.refund": "Order refunded" })
 *   registerPermissions({ admin: ["orders:manage"], user: ["orders:view"] })
 *   registerHook("exportData" | "userDeleted", fn)
 */

/** @typedef {import("../types.js").NotificationCategory} NotificationCategory */
/** @typedef {Required<Pick<NotificationCategory, "id" | "label" | "description" | "locked">> & { defaults: Record<import("../types.js").Channel, boolean> }} ResolvedCategory */
/** @typedef {keyof typeof hooks} HookName */

/** @type {Map<string, ResolvedCategory>} */
const notificationCategories = new Map();
/** @type {Map<string, string>} */
const auditActions = new Map();
/** @type {Map<string, Set<string>>} role -> permissions */
const rolePermissions = new Map();
/** @type {{ exportData: Function[], userDeleted: Function[] }} */
const hooks = { exportData: [], userDeleted: [] };

/**
 * @param {NotificationCategory} category
 *   `locked` channels are always on and can't be disabled by the user (e.g. in-app security alerts).
 */
export function registerNotificationCategory(category) {
    if (!/^[a-z][a-z0-9_-]{1,31}$/.test(category.id)) throw new Error(`Invalid notification category id "${category.id}"`);
    notificationCategories.set(category.id, {
        description: "",
        locked: [],
        ...category,
        defaults: { inApp: true, email: false, push: false, ...category.defaults },
    });
}
export const getNotificationCategories = () => [...notificationCategories.values()];
/** @param {string} id */
export const getNotificationCategory = (id) => notificationCategories.get(id);
/** @param {string} id */
export const isNotificationCategory = (id) => notificationCategories.has(id);

/** @param {Record<string, string>} labels action key → human-readable label */
export function registerAuditActions(labels) {
    for (const [action, label] of Object.entries(labels)) auditActions.set(action, label);
}
/** @param {string} action */
export const auditLabel = (action) => auditActions.get(action) ?? action;

/** @param {Record<string, string[]>} map role → permissions to add */
export function registerPermissions(map) {
    for (const [role, perms] of Object.entries(map)) {
        if (!rolePermissions.has(role)) rolePermissions.set(role, new Set());
        const set = /** @type {Set<string>} */ (rolePermissions.get(role));
        for (const p of perms) set.add(p);
    }
}
/** @param {string} role */
export const permissionsForRole = (role) => [...(rolePermissions.get(role) ?? [])];
/**
 * What a new employee starts with when no permissions are chosen: by default everything an employee
 * may be granted (modules provide the list). Admins can narrow it at any time.
 */
/** @type {() => string[]} */
let employeeDefaults = () => [];
/** @param {() => string[]} fn */
export const setDefaultEmployeePermissions = (fn) => {
    employeeDefaults = fn;
};
export const defaultEmployeePermissions = () => [...new Set(employeeDefaults())];

export const allPermissions = () => [...new Set([...rolePermissions.values()].flatMap((s) => [...s]))].sort();

/** @param {string} name @param {Function} fn */
export function registerHook(name, fn) {
    if (!(name in hooks)) throw new Error(`Unknown hook "${name}"`);
    hooks[/** @type {HookName} */ (name)].push(fn);
}
/**
 * Run every registered hook; results are returned in registration order.
 * @param {HookName} name
 * @param {...unknown} args
 */
export const runHooks = (name, ...args) => Promise.all(hooks[name].map((fn) => fn(...args)));
