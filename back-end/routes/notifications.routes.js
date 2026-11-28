import { Router } from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { Notification } from "../models/notification.model.js";
import { PushSubscription } from "../models/pushSubscription.model.js";
import { getNotificationCategories, isNotificationCategory } from "../core/registry.js";
import { requireAuth } from "../middleware/auth.js";
import { limits } from "../middleware/security.js";
import { fields, validate } from "../middleware/validate.js";
import { notify, publish, serializeNotification, subscribe } from "../services/notification.service.js";
import { notFound } from "../utils/AppError.js";
import { parseUserAgent } from "../utils/device.js";

const router = Router();
router.use(requireAuth);
const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

/** Registered categories, so clients can build preference UIs and filters without hard-coding. */
router.get("/categories", (req, res) => {
    ok(res, { categories: getNotificationCategories().map(({ id, label, description, locked }) => ({ id, label, description, locked })) });
});

/* Real-time stream (Server-Sent Events). The browser reconnects automatically. */
router.get("/stream", (req, res) => {
    res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
    });
    res.write("retry: 5000\n\n");
    const send = ({ event, data }) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const unsubscribe = subscribe(String(req.user._id), send);
    send({ event: "ready", data: { at: new Date().toISOString() } });
    const heartbeat = setInterval(() => res.write(": ping\n\n"), 25_000);
    req.on("close", () => {
        clearInterval(heartbeat);
        unsubscribe();
    });
});

router.get(
    "/",
    validate({
        query: z.object({
            filter: z.enum(["all", "unread"]).default("all"),
            category: z.string().refine((c) => c === "all" || isNotificationCategory(c), "Unknown category").default("all"),
            before: z.iso.datetime().optional(), // cursor = createdAt of the last item
            limit: z.coerce.number().int().min(1).max(50).default(20),
        }),
    }),
    async (req, res) => {
        const { filter, category, before, limit } = req.valid.query;
        const q = { user: req.user._id };
        if (filter === "unread") q.readAt = null;
        if (category !== "all") q.category = category;
        if (before) q.createdAt = { $lt: new Date(before) };
        const [items, unread] = await Promise.all([
            Notification.find(q).sort({ createdAt: -1 }).limit(limit + 1).lean(),
            Notification.countDocuments({ user: req.user._id, readAt: null }),
        ]);
        const hasMore = items.length > limit;
        const page = items.slice(0, limit).map(serializeNotification);
        ok(res, { items: page, unread, nextCursor: hasMore ? page.at(-1).createdAt : null });
    }
);

router.get("/unread-count", async (req, res) => {
    ok(res, { unread: await Notification.countDocuments({ user: req.user._id, readAt: null }) });
});

const broadcastCount = async (userId) =>
    publish(String(userId), "unread", { unread: await Notification.countDocuments({ user: userId, readAt: null }) });

router.patch("/:id", validate({ params: z.object({ id: fields.objectId }), body: z.object({ read: z.boolean() }) }), async (req, res) => {
    const n = await Notification.findOneAndUpdate(
        { _id: req.valid.params.id, user: req.user._id },
        { $set: { readAt: req.valid.body.read ? new Date() : null } },
        { returnDocument: "after" }
    );
    if (!n) throw notFound("Notification not found");
    await broadcastCount(req.user._id);
    ok(res, { notification: serializeNotification(n) });
});

router.post("/read-all", async (req, res) => {
    const r = await Notification.updateMany({ user: req.user._id, readAt: null }, { $set: { readAt: new Date() } });
    await broadcastCount(req.user._id);
    ok(res, { updated: r.modifiedCount });
});

router.delete("/:id", validate({ params: z.object({ id: fields.objectId }) }), async (req, res) => {
    const r = await Notification.deleteOne({ _id: req.valid.params.id, user: req.user._id });
    if (!r.deletedCount) throw notFound("Notification not found");
    await broadcastCount(req.user._id);
    ok(res, { deleted: true });
});

router.delete("/", validate({ query: z.object({ scope: z.enum(["read", "all"]).default("read") }) }), async (req, res) => {
    const q = { user: req.user._id };
    if (req.valid.query.scope === "read") q.readAt = { $ne: null };
    const r = await Notification.deleteMany(q);
    await broadcastCount(req.user._id);
    ok(res, { deleted: r.deletedCount });
});

/* Lets a user verify their notification setup end-to-end (in-app, push and email). */
router.post("/test", limits.write, async (req, res) => {
    const n = await notify(req.user._id, {
        category: "system",
        level: "info",
        title: "Test notification",
        body: "If you can see this, notifications are working on this device.",
        link: "/notifications",
    });
    ok(res, { notification: n }, 201);
});

/* ----------------------------------------------------------------------------------------- */
/* Web Push subscriptions                                                                    */
/* ----------------------------------------------------------------------------------------- */

router.get("/push/config", async (req, res) => {
    const devices = await PushSubscription.find({ user: req.user._id }).select("device createdAt lastSuccessAt").lean();
    ok(res, {
        enabled: env.push.enabled,
        publicKey: env.push.enabled ? env.push.publicKey : null,
        devices: devices.map((d) => ({ id: String(d._id), device: d.device, createdAt: d.createdAt, lastSuccessAt: d.lastSuccessAt })),
    });
});

const pushEndpoint = z
    .string()
    .url()
    .max(1000)
    .refine((u) => u.startsWith("https://"), "Push endpoints must use HTTPS");

router.post(
    "/push/subscribe",
    limits.write,
    validate({
        body: z.object({
            endpoint: pushEndpoint,
            keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }),
        }),
    }),
    async (req, res) => {
        const { endpoint, keys } = req.valid.body;
        // Upsert by endpoint: re-subscribing the same browser never creates duplicates,
        // and an endpoint previously owned by another account is reassigned to the current one.
        await PushSubscription.findOneAndUpdate(
            { endpoint },
            { $set: { user: req.user._id, keys, device: parseUserAgent(req.get("user-agent")) } },
            { upsert: true }
        );
        await req.user.updateOne({ $set: { "preferences.notifications.push": true } });
        ok(res, { subscribed: true }, 201);
    }
);

router.post("/push/unsubscribe", validate({ body: z.object({ endpoint: z.string().max(1000) }) }), async (req, res) => {
    await PushSubscription.deleteOne({ endpoint: req.valid.body.endpoint, user: req.user._id });
    ok(res, { subscribed: false });
});

router.delete("/push/devices/:id", validate({ params: z.object({ id: fields.objectId }) }), async (req, res) => {
    const r = await PushSubscription.deleteOne({ _id: req.valid.params.id, user: req.user._id });
    if (!r.deletedCount) throw notFound("Device not found");
    ok(res, { removed: true });
});

export default router;
