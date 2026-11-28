import { Router } from "express";
import { z } from "zod";
import { sendMail } from "../../config/mailer.js";
import { optionalAuth, requireAuth, requirePermission } from "../../middleware/auth.js";
import { limits } from "../../middleware/security.js";
import { fields, validate } from "../../middleware/validate.js";
import { audit } from "../../services/audit.service.js";
import { emailLayout } from "../../services/email.templates.js";
import { notifyLater } from "../../services/notification.service.js";
import { notFound } from "../../utils/AppError.js";
import { logger } from "../../utils/logger.js";
import { SupportTicket, TICKET_CATEGORIES, TICKET_STATUSES } from "./ticket.model.js";

// Module-owned configuration: read here, not in the core env schema.
const SUPPORT_EMAIL = /^\S+@\S+\.\S+$/.test(process.env.SUPPORT_EMAIL ?? "") ? process.env.SUPPORT_EMAIL : null;

/**
 * OPTIONAL MODULE: Support — a contact form and an inbox for handling requests.
 *
 * It doubles as the reference for writing modules: everything it adds to the app
 * (routes, permissions, a notification category, audit events, export/delete hooks)
 * is declared here, and the core never imports it. Disable it with MODULES= in .env,
 * or delete this folder and front-end/src/modules/support.
 */

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });
const serialize = (t) => ({ id: String(t._id), name: t.name, email: t.email, subject: t.subject, category: t.category, message: t.message, status: t.status, createdAt: t.createdAt });

const ticketEmail = (t) => ({
    subject: `[Support] ${t.subject}`,
    ...emailLayout({ heading: `New support request: ${t.subject}`, paragraphs: [`From: ${t.name || "—"} <${t.email}>`, `Category: ${t.category}`, t.message] }),
});

const router = Router();
const pageQuery = {
    page: z.coerce.number().int().min(1).max(1000).default(1),
    limit: z.coerce.number().int().min(5).max(100).default(10),
};

/** Contact form — open to visitors and signed-in users. Stored, and emailed to SUPPORT_EMAIL if set. */
router.post(
    "/tickets",
    limits.write,
    optionalAuth,
    validate({
        body: z.object({
            name: z.string().trim().max(120).optional().default(""),
            email: fields.email,
            subject: z.string().trim().min(3, "Add a short subject").max(160),
            category: z.enum(TICKET_CATEGORIES).default("other"),
            message: z.string().trim().min(10, "Tell us a bit more (at least 10 characters)").max(5000),
            website: z.string().max(0, "Invalid submission").optional(), // honeypot
        }),
    }),
    async (req, res) => {
        const { website: _hp, ...data } = req.valid.body;
        const ticket = await SupportTicket.create({ ...data, user: req.user?._id ?? null });
        if (req.user) {
            await audit(req, "support.ticket.create", { meta: { ticket: String(ticket._id) } });
            notifyLater(req.user._id, {
                category: "support",
                level: "success",
                title: "We received your message",
                body: `Request “${ticket.subject}” is open. We usually reply within one business day.`,
                link: "/help",
            });
        }
        if (SUPPORT_EMAIL) {
            sendMail({ to: SUPPORT_EMAIL, ...ticketEmail(ticket) }).catch((err) => logger.warn("Support email failed", { err }));
        }
        ok(res, { id: String(ticket._id), status: ticket.status }, 201);
    }
);

router.get(
    "/tickets",
    requireAuth,
    requirePermission("support:view"),
    validate({ query: z.object({ ...pageQuery, status: z.enum(["all", ...TICKET_STATUSES]).default("all") }) }),
    async (req, res) => {
        const { page, limit, status } = req.valid.query;
        const q = status === "all" ? {} : { status };
        const [items, total] = await Promise.all([SupportTicket.find(q).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), SupportTicket.countDocuments(q)]);
        ok(res, { items: items.map(serialize), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
    }
);

router.patch(
    "/tickets/:id",
    requireAuth,
    requirePermission("support:manage"),
    validate({ params: z.object({ id: fields.objectId }), body: z.object({ status: z.enum(TICKET_STATUSES) }) }),
    async (req, res) => {
        const t = await SupportTicket.findByIdAndUpdate(req.valid.params.id, { $set: { status: req.valid.body.status } }, { returnDocument: "after" });
        if (!t) throw notFound("Ticket not found");
        await audit(req, "support.ticket.update", { user: t.user ?? undefined, meta: { ticket: String(t._id), status: t.status } });
        if (t.user && req.valid.body.status === "resolved") {
            notifyLater(t.user, { category: "support", level: "success", title: "Support request resolved", body: `“${t.subject}” was marked as resolved.`, link: "/help" });
        }
        ok(res, { ticket: serialize(t) });
    }
);

export default {
    id: "support",
    routes: [{ path: "/support", router }],
    permissions: { admin: ["support:view", "support:manage"] },
    notificationCategories: [{ id: "support", label: "Support", description: "Replies and updates to your support requests", defaults: { inApp: true, email: true, push: false } }],
    auditActions: { "support.ticket.create": "Support request sent", "support.ticket.update": "Support request status changed" },
    hooks: {
        exportData: async (userId) => ({ supportTickets: (await SupportTicket.find({ user: userId }).lean()).map(serialize) }),
        // Keep tickets for the support team's records, but detach them from the deleted account.
        userDeleted: (userId) => SupportTicket.updateMany({ user: userId }, { $set: { user: null } }),
    },
};
