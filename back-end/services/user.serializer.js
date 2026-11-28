import { permissionsFor, SUPER_ADMIN_ROLE } from "../config/permissions.js";
import { env } from "../config/env.js";
import { getNotificationCategories } from "../core/registry.js";
import { publicFileUrl } from "./file.service.js";

const plain = (v) => (v instanceof Map ? Object.fromEntries(v) : v ?? {});

/**
 * Effective channel settings for every registered category: the user's stored choices
 * layered over the category defaults, with locked channels forced on.
 */
export function resolveCategoryPrefs(stored) {
    const saved = plain(stored);
    return Object.fromEntries(
        getNotificationCategories().map((c) => {
            const mine = saved[c.id]?.toObject ? saved[c.id].toObject() : saved[c.id] ?? {};
            const merged = { ...c.defaults };
            for (const ch of ["inApp", "email", "push"]) if (typeof mine[ch] === "boolean") merged[ch] = mine[ch];
            for (const ch of c.locked) merged[ch] = true;
            return [c.id, merged];
        })
    );
}

function serializePreferences(prefs) {
    const p = prefs?.toObject ? prefs.toObject({ flattenMaps: false }) : { ...(prefs ?? {}) };
    if (p.notifications) p.notifications = { ...p.notifications, categories: resolveCategoryPrefs(prefs?.notifications?.categories ?? p.notifications.categories) };
    return p;
}

/** The only shape in which a user ever leaves the server. Secrets are never included. */
export function toPublicUser(user) {
    const u = user.toObject ? user.toObject({ virtuals: true }) : user;
    return {
        id: String(u._id),
        firstName: u.firstName,
        lastName: u.lastName,
        fullName: `${u.firstName} ${u.lastName}`.trim(),
        username: u.username ?? null,
        email: u.email,
        emailVerified: Boolean(u.emailVerified),
        pendingEmail: u.pendingEmail ?? null,
        role: u.role,
        permissions: permissionsFor(u),
        status: u.status,
        avatarUrl: publicFileUrl(u.avatarFile),
        bio: u.bio ?? "",
        phone: u.phone ?? "",
        location: u.location ?? "",
        website: u.website ?? "",
        twoFactorEnabled: Boolean(u.twoFactor?.enabled),
        // Super admins must turn on 2FA before anything else works (the server enforces it).
        twoFactorSetupRequired: env.security.superAdmin2fa && u.role === SUPER_ADMIN_ROLE && !u.twoFactor?.enabled,
        passwordSet: u.passwordSet !== false,
        mustChangePassword: Boolean(u.mustChangePassword),
        passwordChangedAt: u.passwordChangedAt ?? null,
        preferences: serializePreferences(user.preferences ?? u.preferences),
        lastLoginAt: u.lastLoginAt ?? null,
        createdAt: u.createdAt,
    };
}

/** Compact form for admin tables. */
export const toAdminUser = (u) => ({
    id: String(u._id),
    fullName: `${u.firstName} ${u.lastName}`.trim(),
    email: u.email,
    role: u.role,
    status: u.status,
    emailVerified: Boolean(u.emailVerified),
    emailVerifiedAt: u.emailVerifiedAt ?? null,
    invitationPending: u.passwordSet === false && !u.emailVerified && Boolean(u.invitedBy),
    twoFactorEnabled: Boolean(u.twoFactor?.enabled),
    avatarUrl: publicFileUrl(u.avatarFile),
    lastLoginAt: u.lastLoginAt ?? null,
    createdAt: u.createdAt,
});
