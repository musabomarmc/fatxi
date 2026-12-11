import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../../middleware/auth.js";
import { idParam, paginationQuery, validate } from "../../middleware/validate.js";
import { uploadSingle } from "../../middleware/upload.js";
import { logger } from "../../utils/logger.js";
import { allow } from "../products/services/authz.js";
import { ok } from "../products/services/common.js";
import { ALL_METHODS, PAYMENT_METHODS } from "../../../shared/paymentMethods.js";
import { FINANCE_CATEGORY_IDS } from "../../../shared/financeCategories.js";
import {
    STATEMENT_KINDS,
    addAttachment,
    attachmentStream,
    createTransaction,
    customerStatements,
    dashboard,
    expenseStatement,
    getTransaction,
    ledger,
    listTransactions,
    moneyFlow,
    movementDetail,
    openingBalances,
    otherStatement,
    partnerStatements,
    partyOptions,
    periodReport,
    profitAndLoss,
    salesStatement,
    supplierStatements,
    toTransaction,
    voidTransaction,
} from "./services.js";

/** /api/finance — sign-in required. Reading needs "reports:finance"; recording and voiding their own permissions. */
const router = Router();
router.use(requireAuth);

const view = allow("reports:finance");
const when = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/, "Use a valid date").optional().or(z.literal("").transform(() => undefined));
const opt = (schema) => schema.optional().or(z.literal("").transform(() => undefined));
const text = (max) => z.string().trim().max(max);
const period = { from: when, to: when };
const filters = {
    ...period,
    account: opt(z.enum(ALL_METHODS)),
    group: opt(z.enum(["in", "out", "transfer", "opening"])),
    type: opt(text(40)),
    class: opt(text(20)),
    source: opt(text(30)),
    partyKind: opt(text(20)),
    partyId: opt(text(24)),
    recordedBy: opt(text(80)),
    search: opt(text(100)),
};

router.get("/dashboard", view, validate({ query: z.object(period) }), async (req, res) => ok(res, await dashboard(req.valid.query)));
router.get("/report", view, validate({ query: z.object(period) }), async (req, res) => ok(res, await periodReport(req.valid.query)));
router.get("/profit-and-loss", view, validate({ query: z.object(period) }), async (req, res) => ok(res, await profitAndLoss(req.valid.query)));
router.get("/ledger", view, validate({ query: z.object({ ...paginationQuery({ defaultLimit: 50, maxLimit: 5000 }), ...filters, order: opt(z.enum(["asc", "desc"])) }) }), async (req, res) => {
    const { page, limit, ...f } = req.valid.query;
    ok(res, await ledger(f, { page, limit }));
});
router.get("/money/:side", view, validate({ params: z.object({ side: z.enum(["in", "out"]) }), query: z.object({ ...paginationQuery({ defaultLimit: 50, maxLimit: 5000 }), ...filters }) }), async (req, res) => {
    const { page, limit, ...f } = req.valid.query;
    ok(res, await moneyFlow(req.valid.params.side, f, { page, limit }));
});
router.get("/movements/:source/:id", view, validate({ params: z.object({ source: text(30), id: z.string().regex(/^[a-f\d]{24}$/i, "Invalid id") }) }), async (req, res) => ok(res, await movementDetail(req.valid.params.source, req.valid.params.id)));

/* Statements */
router.get("/statements/customers", view, validate({ query: z.object({ ...paginationQuery({ defaultLimit: 50, maxLimit: 5000 }), ...period, search: opt(text(100)), all: opt(z.enum(["true", "false"])) }) }), async (req, res) => {
    const { page, limit, ...f } = req.valid.query;
    ok(res, await customerStatements(f, { page, limit }));
});
router.get("/statements/suppliers", view, validate({ query: z.object({ ...paginationQuery({ defaultLimit: 50, maxLimit: 5000 }), ...period, search: opt(text(100)), all: opt(z.enum(["true", "false"])) }) }), async (req, res) => {
    const { page, limit, ...f } = req.valid.query;
    ok(res, await supplierStatements(f, { page, limit }));
});
router.get("/statements/expenses", view, validate({ query: z.object({ ...paginationQuery({ defaultLimit: 100, maxLimit: 5000 }), ...filters, category: opt(text(60)) }) }), async (req, res) => {
    const { page, limit, ...f } = req.valid.query;
    ok(res, await expenseStatement(f, { page, limit }));
});
router.get("/statements/sales", view, validate({ query: z.object({ ...paginationQuery({ defaultLimit: 50, maxLimit: 5000 }), ...period, search: opt(text(40)) }) }), async (req, res) => {
    const { page, limit, ...f } = req.valid.query;
    ok(res, await salesStatement(f, { page, limit }));
});
router.get("/statements/partners", view, validate({ query: z.object({ ...period, partnerId: opt(text(24)) }) }), async (req, res) => ok(res, await partnerStatements(req.valid.query)));
router.get("/statements/other/:kind", view, validate({ params: z.object({ kind: z.enum(STATEMENT_KINDS) }), query: z.object({ ...paginationQuery({ defaultLimit: 100, maxLimit: 5000 }), ...filters }) }), async (req, res) => {
    const { page, limit, ...f } = req.valid.query;
    ok(res, await otherStatement(req.valid.params.kind, f, { page, limit }));
});

/* Other transactions */
const amount = z.union([z.number().positive().finite(), z.string().trim().regex(/^\d+(\.\d+)?$/, "Enter a valid amount")]);
const txBody = z.object({
    category: z.enum(FINANCE_CATEGORY_IDS),
    amount,
    account: z.enum(PAYMENT_METHODS, { message: "Choose the account" }),
    toAccount: opt(z.enum(PAYMENT_METHODS)),
    occurredAt: opt(z.string().trim().max(40)),
    party: z.object({ id: opt(z.string().regex(/^[a-f\d]{24}$/i, "Invalid id")), name: text(120).default(""), phone: text(30).default("") }).default({ name: "", phone: "" }),
    relatedDocument: text(60).default(""),
    reference: text(80).default(""),
    description: text(300).default(""),
    reason: text(500).default(""),
    updateCapital: z.boolean().default(true),
    idempotencyKey: opt(z.string().trim().max(80)),
});
router.get("/transactions", view, validate({ query: z.object({ ...paginationQuery({ defaultLimit: 50, maxLimit: 1000 }), ...period, category: opt(z.enum(FINANCE_CATEGORY_IDS)), direction: opt(z.enum(["in", "out", "transfer"])), account: opt(z.enum(ALL_METHODS)), status: opt(z.enum(["posted", "voided"])), search: opt(text(100)) }) }), async (req, res) => {
    const { page, limit, ...f } = req.valid.query;
    ok(res, await listTransactions(f, { page, limit }));
});
router.post("/transactions", allow("finance:record"), validate({ body: txBody }), async (req, res) => ok(res, { transaction: toTransaction(await createTransaction(req, req.valid.body)) }, 201));
router.get("/transactions/:id", view, validate({ params: idParam }), async (req, res) => ok(res, { transaction: toTransaction(await getTransaction(req.valid.params.id)) }));
router.post("/transactions/:id/void", allow("finance:void"), validate({ params: idParam, body: z.object({ reason: z.string().trim().min(3, "Explain why").max(300) }) }), async (req, res) => ok(res, { transaction: toTransaction(await voidTransaction(req, req.valid.params.id, req.valid.body.reason)) }));
router.post("/transactions/:id/attachments", allow("finance:record"), validate({ params: idParam }), uploadSingle({ field: "file", maxBytes: 8 * 1024 * 1024 }), async (req, res) => ok(res, { transaction: toTransaction(await addAttachment(req, req.valid.params.id, req.file)) }, 201));
router.get("/transactions/:id/attachments/:fileId", view, validate({ params: z.object({ id: z.string().regex(/^[a-f\d]{24}$/i), fileId: z.string().regex(/^[a-f\d]{24}$/i) }) }), async (req, res) => {
    const { file, stream } = await attachmentStream(req.valid.params.id, req.valid.params.fileId);
    res.setHeader("Content-Type", file.mimeType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, max-age=300");
    stream.on("error", (err) => {
        logger.error("Finance document missing", { file: String(file._id), err });
        if (!res.headersSent) res.status(404).end();
        else res.destroy();
    });
    stream.pipe(res);
});
router.get("/opening-balances", view, async (req, res) => ok(res, { items: await openingBalances() }));
router.get("/parties/:kind", allow("finance:record"), validate({ params: z.object({ kind: z.enum(["customer", "supplier", "partner"]) }), query: z.object({ search: text(100).default("") }) }), async (req, res) => ok(res, { items: await partyOptions(req.valid.params.kind, req.valid.query.search) }));

export default router;
