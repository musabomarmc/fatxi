import * as webpush from "web-push";
import { env } from "../config/env.js";
import { bus } from "./realtime/index.js";
import { sendMail } from "../config/mailer.js";
import { Notification } from "../models/notification.model.js";
import { PushSubscription } from "../models/pushSubscription.model.js";
import { User } from "../models/user.model.js";
import { getNotificationCategory } from "../core/registry.js";
import { templates } from "./email.templates.js";
import { resolveCategoryPrefs } from "./user.serializer.js";
import { logger } from "../utils/logger.js";

if (env.push.enabled) webpush.setVapidDetails(env.push.subject, env.push.publicKey, env.push.privateKey);

/** Live events for one user's open SSE connections, via the pluggable bus (services/realtime). */
const channel = (userId) => `user:${userId}`;
export const subscribe = (userId, listener) => bus.subscribe(channel(userId), listener);
export const publish = (userId, event, data) => bus.publish(channel(userId), { event, data });
export const listenerCount = (userId) => bus.listenerCount(channel(userId));

export const serializeNotification = (n) => ({
    id: String(n._id),
    category: n.category,
    title: n.title,
    body: n.body,
    link: n.link,
    level: n.level,
    read: Boolean(n.readAt),
    createdAt: n.createdAt,
});

/** True when "now" falls inside the user's Do Not Disturb window (handles windows crossing midnight). */
export function inQuietHours(prefs, now = new Date()) {
    const dnd = prefs?.notifications?.dnd;
    if (!dnd?.enabled) return false;
    const tz = prefs.timezone && prefs.timezone !== "auto" ? prefs.timezone : prefs.resolvedTimezone || "UTC";
    let hhmm;
    try {
        hhmm = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
    } catch {
        hhmm = now.toISOString().slice(11, 16);
    }
    const { start, end } = dnd;
    return start <= end ? hhmm >= start && hhmm < end : hhmm >= start || hhmm < end;
}

async function sendPush(userId, notification) {
    if (!env.push.enabled) return;
    const subs = await PushSubscription.find({ user: userId });
    const payload = JSON.stringify({
        id: notification.id,
        title: notification.title,
        body: notification.body,
        url: notification.link || "/notifications",
        tag: `n-${notification.id}`, // same tag on every device → the OS never shows duplicates
        category: notification.category,
    });
    await Promise.all(
        subs.map(async (sub) => {
            try {
                await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, payload, { TTL: 60 * 60, urgency: "normal" });
                sub.lastSuccessAt = new Date();
                await sub.save();
            } catch (err) {
                // 404/410 → the browser revoked the subscription; clean it up.
                if (err.statusCode === 404 || err.statusCode === 410) await sub.deleteOne();
                else logger.warn("Push delivery failed", { status: err.statusCode });
            }
        })
    );
}

/**
 * Deliver a notification on every channel the user has enabled for its category.
 *   - in-app: stored + pushed live over SSE (security notices are always stored)
 *   - push:   OS notification via Web Push, suppressed during Do Not Disturb
 *   - email:  optional; security alerts use the dedicated security template
 */
export async function notify(userId, { category, title, body = "", link = null, level = "info" }) {
    if (!env.features.notifications) return null;
    const def = getNotificationCategory(category);
    if (!def) throw new Error(`Unknown notification category "${category}" — register it with registerNotificationCategory()`);
    const user = await User.findById(userId).select("email firstName preferences status");
    if (!user || user.status !== "active") return null;
    const prefs = user.preferences?.notifications ?? {};
    const cat = resolveCategoryPrefs(prefs.categories)[category];

    let saved = null;
    // Locked in-app categories (e.g. security) are stored even if the user muted in-app globally.
    const wantsInApp = def.locked.includes("inApp") || (prefs.inApp !== false && cat.inApp);
    if (wantsInApp) {
        saved = serializeNotification(await Notification.create({ user: userId, category, title, body, link, level }));
        publish(userId, "notification", saved);
    }

    const tasks = [];
    if (saved && prefs.push && cat.push && !inQuietHours(user.preferences)) tasks.push(sendPush(userId, saved));
    if (prefs.email !== false && cat.email) {
        const tpl = category === "security" ? templates.securityAlert(title, body) : templates.notification(title, body, link);
        tasks.push(sendMail({ to: user.email, ...tpl }));
    }
    const results = await Promise.allSettled(tasks);
    for (const r of results) if (r.status === "rejected") logger.warn("Notification channel failed", { err: r.reason });
    return saved;
}

/** Fire-and-forget variant for request handlers that shouldn't wait on delivery. */
export const notifyLater = (userId, payload) => {
    notify(userId, payload).catch((err) => logger.error("notify failed", { err }));
};
