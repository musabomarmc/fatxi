// @ts-check
import { can } from "../config/permissions.js";
import { publicFileUrl } from "./file.service.js";

/**
 * Privacy rules for showing one user to another. Every feature that displays another user's
 * profile (member pages, comments, team lists, mentions…) must go through toProfileView().
 *
 *   profileVisibility  "public"  → anyone, including signed-out visitors
 *                      "members" → signed-in users only
 *                      "private" → nobody else
 *   showEmail          include the email address
 *   activityStatus     include when they were last active
 *
 * The user themself and staff with "users:view" always see the full view. Phone number is
 * never shown to other users. Returns null when the viewer may not see the profile — callers
 * should answer 404 so private profiles can't be discovered.
 */
/**
 * @param {any} target user document being viewed
 * @param {any} [viewer] signed-in user, if any
 */
export function toProfileView(target, viewer) {
    const isSelf = viewer && String(viewer._id) === String(target._id);
    const isStaff = viewer && can(viewer, "users:view");
    const privacy = target.preferences?.privacy ?? {};
    const visibility = privacy.profileVisibility ?? "members";

    if (!isSelf && !isStaff) {
        if (target.status !== "active") return null;
        if (visibility === "private") return null;
        if (visibility === "members" && !viewer) return null;
    }
    const full = isSelf || isStaff;
    return {
        id: String(target._id),
        fullName: `${target.firstName} ${target.lastName}`.trim(),
        username: target.username ?? null,
        avatarUrl: publicFileUrl(target.avatarFile),
        bio: target.bio ?? "",
        location: target.location ?? "",
        website: target.website ?? "",
        memberSince: target.createdAt,
        email: full || privacy.showEmail ? target.email : null,
        lastActiveAt: full || privacy.activityStatus !== false ? target.lastLoginAt ?? null : null,
    };
}
