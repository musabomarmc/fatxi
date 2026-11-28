import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRecentAuth } from "../../middleware/auth.js";
import { fields, validate } from "../../middleware/validate.js";
import { allow } from "../products/services/authz.js";
import { ok } from "../products/services/common.js";
import { can } from "../../config/permissions.js";
import { forbidden, notFound } from "../../utils/AppError.js";
import { AUTH_METHODS, SK_METHODS, SK_STATUSES, SK_TYPES, SafekeepingTransaction } from "./models.js";
import {
    approveTransaction,
    closeTransaction,
    completeTransaction,
    createOwner,
    createTransaction,
    getSettings,
    listOwners,
    listTransactions,
    ownerEvents,
    ownerProfile,
    reconcile,
    reverseTransaction,
    saveSettings,
    summary,
    toOwner,
    toSettings,
    toTx,
    updateOwner,
} from "./service.js";

/**
 * /api/safekeeping — Safekeeping funds. Sign-in required; every permission is checked here.
 * Sensitive steps (paying money out, business use, approvals, adjustments, reversals) also need the
 * password re-entered recently (step-up authentication).
 */
const router = Router();
router.use(requireAuth);

const idParam = z.object({ id: fields.objectId });
const optionalId = fields.objectId.optional().or(z.literal("").transform(() => undefined));
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional().or(z.literal("").transform(() => undefined));
const amount = z.union([z.number().positive().finite(), z.string().trim().regex(/^\d+(\.\d+)?$/, "Enter a valid amount")]);
const text = (max) => z.string().trim().max(max);
const reason = z.string().trim().min(3, "Explain why").max(300);
const pageQuery = { page: z.coerce.number().int().min(1).max(10_000).default(1), limit: z.coerce.number().int().min(5).max(200).default(25) };
/** Middleware form of the step-up check, for use inside a handler. */
const recentAuth = (req) => new Promise((resolve, reject) => requireRecentAuth(req, null, (err) => (err ? reject(err) : resolve())));

const ownerBody = z.object({ name: z.string().trim().min(2, "Enter the full name").max(120), phone: text(30).default(""), idNumber: text(60).default(""), address: text(300).default(""), notes: text(1000).default("") });

router.get("/summary", allow("safekeeping:view"), async (req, res) => ok(res, await summary()));
router.get("/reconcile", allow("safekeeping:view"), async (req, res) => ok(res, await reconcile()));

router.get("/settings", allow("safekeeping:view"), async (req, res) => ok(res, { settings: toSettings(await getSettings()) }));
router.put(
    "/settings",
    allow("safekeeping:settings"),
    requireRecentAuth,
    validate({ body: z.object({ largeAmount: amount, withdrawalNeedsApproval: z.boolean(), transferNeedsApproval: z.boolean(), useNeedsApproval: z.boolean() }) }),
    async (req, res) => ok(res, { settings: toSettings(await saveSettings(req, req.valid.body)) })
);

/* Owners */
router.get("/owners", allow("safekeeping:view"), validate({ query: z.object({ ...pageQuery, search: text(100).default(""), status: z.enum(["all", "active", "used"]).default("all") }) }), async (req, res) => ok(res, await listOwners(req.valid.query)));
router.post("/owners", allow("safekeeping:manage"), validate({ body: ownerBody }), async (req, res) => ok(res, { owner: toOwner(await createOwner(req, req.valid.body)) }, 201));
router.patch("/owners/:id", allow("safekeeping:manage"), validate({ params: idParam, body: ownerBody.partial() }), async (req, res) => ok(res, { owner: toOwner(await updateOwner(req, req.valid.params.id, req.valid.body)) }));
router.get("/owners/:id", allow("safekeeping:view"), validate({ params: idParam }), async (req, res) => ok(res, await ownerProfile(req.valid.params.id)));
router.get("/owners/:id/events", allow("safekeeping:view"), validate({ params: idParam, query: z.object(pageQuery) }), async (req, res) => ok(res, await ownerEvents(req.valid.params.id, req.valid.query)));

/** Register money in / out / used / repaid for an owner. */
router.post(
    "/owners/:id/transactions",
    allow("safekeeping:view"),
    validate({
        params: idParam,
        body: z.object({
            type: z.enum(SK_TYPES.filter((t) => t !== "REVERSAL")),
            amount,
            direction: z.union([z.literal(1), z.literal(-1)]).optional(),
            method: z.enum(SK_METHODS).optional(),
            depositorName: text(120).optional(),
            recipient: z.object({ name: text(120), phone: text(30).default(""), idNumber: text(60).default("") }).optional(),
            authorization: z.object({ method: z.enum(AUTH_METHODS), givenAt: z.iso.datetime().optional(), reference: text(120).default(""), note: text(500).default("") }).optional(),
            reason: text(500).default(""),
            externalReference: text(120).default(""),
            expectedRepaymentDate: day,
            useId: optionalId,
            handedOver: z.boolean().default(true),
            recipientReceived: z.boolean().default(false),
            recipientNote: text(300).default(""),
            idempotencyKey: z.string().trim().min(8).max(100).optional(),
        }),
    }),
    async (req, res) => {
        const b = req.valid.body;
        // Paying out, using held money and adjustments need the password again (deposits and repayments don't).
        if (["WITHDRAWAL", "TRANSFER", "BUSINESS_USE", "ADJUSTMENT"].includes(b.type) && !(["WITHDRAWAL", "TRANSFER"].includes(b.type) && b.handedOver === false)) await recentAuth(req);
        const { transaction, replayed } = await createTransaction(req, req.valid.params.id, b);
        ok(res, { transaction: toTx(transaction), replayed }, replayed ? 200 : 201);
    }
);

/* Transactions */
router.get(
    "/transactions",
    allow("safekeeping:view"),
    validate({ query: z.object({ ...pageQuery, ownerId: optionalId, type: z.enum(SK_TYPES).optional().or(z.literal("").transform(() => undefined)), status: z.enum([...SK_STATUSES, "pending"]).optional().or(z.literal("").transform(() => undefined)), method: z.enum(SK_METHODS).optional().or(z.literal("").transform(() => undefined)), by: optionalId, from: day, to: day, search: text(60).default(""), export: z.enum(["true", "false"]).default("false") }) }),
    async (req, res) => {
        const { page, limit, export: exp, ...f } = req.valid.query;
        if (exp === "true") {
            if (!can(req.user, "safekeeping:export")) throw forbidden("You don't have permission to export safekeeping reports.");
            return ok(res, await listTransactions(f, { page: 1, limit: 5000 }));
        }
        ok(res, await listTransactions(f, { page, limit }));
    }
);
router.get("/transactions/:id", allow("safekeeping:view"), validate({ params: idParam }), async (req, res) => {
    const t = await SafekeepingTransaction.findById(req.valid.params.id).lean();
    if (!t) throw notFound("Transaction not found");
    ok(res, { transaction: toTx(t) });
});
router.post("/transactions/:id/approve", allow("safekeeping:approve"), requireRecentAuth, validate({ params: idParam, body: z.object({ note: text(300).default("") }) }), async (req, res) => ok(res, { transaction: toTx(await approveTransaction(req, req.valid.params.id, req.valid.body.note)) }));
router.post("/transactions/:id/reject", allow("safekeeping:approve"), validate({ params: idParam, body: z.object({ reason }) }), async (req, res) => ok(res, { transaction: toTx(await closeTransaction(req, req.valid.params.id, "rejected", req.valid.body.reason)) }));
router.post("/transactions/:id/cancel", allow("safekeeping:view"), validate({ params: idParam, body: z.object({ reason }) }), async (req, res) => ok(res, { transaction: toTx(await closeTransaction(req, req.valid.params.id, "cancelled", req.valid.body.reason)) }));
router.post(
    "/transactions/:id/complete",
    allow("safekeeping:view"),
    requireRecentAuth,
    validate({ params: idParam, body: z.object({ recipientReceived: z.boolean().default(false), note: text(300).default("") }) }),
    async (req, res) => ok(res, { transaction: toTx(await completeTransaction(req, req.valid.params.id, req.valid.body)) })
);
router.post(
    "/transactions/:id/reverse",
    allow("safekeeping:reverse"),
    requireRecentAuth,
    validate({ params: idParam, body: z.object({ reason, idempotencyKey: z.string().trim().min(8).max(100).optional() }) }),
    async (req, res) => {
        const { original, reversal } = await reverseTransaction(req, req.valid.params.id, req.valid.body.reason, req.valid.body.idempotencyKey);
        ok(res, { original: toTx(original), reversal: toTx(reversal) });
    }
);

export default router;
