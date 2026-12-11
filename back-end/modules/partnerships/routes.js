import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../../middleware/auth.js";
import { idParam, optionalId, paginationQuery, validate } from "../../middleware/validate.js";
import { allow } from "../products/services/authz.js";
import { ok } from "../products/services/common.js";
import { ALL_METHODS, DEFAULT_METHOD, PAYMENT_METHODS } from "../../../shared/paymentMethods.js";
import {
    adjustCapital,
    capitalHistory,
    createPartner,
    finalizeMonth,
    getDistribution,
    getPayment,
    getSettings,
    listDistributions,
    listEvents,
    listPartners,
    listPayments,
    monthView,
    myPartnerPage,
    partnerStatement,
    recordPayment,
    resetPartnerPassword,
    saveSettings,
    setPartnerActive,
    setPartnerLogin,
    summary,
    toCapital,
    toDistribution,
    toPartner,
    toPayment,
    toSettings,
    updatePartner,
    voidDistribution,
    voidPayment,
    yearlyReport,
} from "./services.js";

/** /api/partnerships — sign-in required; every permission is checked here. */
const router = Router();
router.use(requireAuth);

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional().or(z.literal("").transform(() => undefined));
const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use a month like 2026-11");
const amount = z.union([z.number().nonnegative().finite(), z.string().trim().regex(/^\d+(\.\d+)?$/, "Enter a valid amount")]);
const percent = z.union([z.number().min(0).max(100), z.string().trim()]);
const text = (max) => z.string().trim().max(max);
const reason = z.string().trim().min(3, "Explain why").max(300);
const year = z.coerce.number().int().min(2000).max(2100).optional();
const month = z.coerce.number().int().min(1).max(12).optional();
const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Choose a partner");
const percentOrNone = (v) => (v === undefined || v === "" ? undefined : v);
const login = z.object({ enabled: z.boolean(), email: z.union([z.email(), z.literal("")]).optional() });

// Shares are never typed: they come from the money each partner put in.
const partnerBody = z.object({
    name: z.string().trim().min(2, "Enter the full name").max(120),
    phone: z.string().trim().min(3, "Enter the partner's phone number").max(30),
    email: z.union([z.email(), z.literal("")]).default(""),
    address: text(300).default(""),
    notes: text(1000).default(""),
});

/* The signed-in partner: their own page only */
router.get("/me", allow("partner:self"), async (req, res) => ok(res, await myPartnerPage(req.user)));

/* Dashboard & settings */
router.get("/summary", allow("partners:view"), validate({ query: z.object({ year }) }), async (req, res) => ok(res, await summary({ year: req.valid.query.year })));
router.get("/settings", allow("partners:view"), async (req, res) => ok(res, { settings: toSettings(await getSettings()) }));
router.put("/settings", allow("partners:manage"), validate({ body: z.object({ reservePercent: percent.default(0), autoFinalize: z.boolean().default(false) }) }), async (req, res) => ok(res, { settings: toSettings(await saveSettings(req, req.valid.body)) }));
router.get("/events", allow("partners:view"), validate({ query: z.object({ ...paginationQuery(), partnerId: optionalId, period: period.optional() }) }), async (req, res) => ok(res, await listEvents(req.valid.query)));

/* Partners */
router.get("/partners", allow("partners:view"), validate({ query: z.object({ includeInactive: z.enum(["true", "false"]).default("true"), search: text(100).default("") }) }), async (req, res) => {
    ok(res, await listPartners({ includeInactive: req.valid.query.includeInactive === "true", search: req.valid.query.search }));
});
router.post("/partners", allow("partners:manage"), validate({ body: partnerBody.extend({ investment: amount.default(0), login: login.optional() }) }), async (req, res) => ok(res, { partner: toPartner(await createPartner(req, req.valid.body)) }, 201));
router.patch("/partners/:id", allow("partners:manage"), validate({ params: idParam, body: partnerBody.partial() }), async (req, res) => {
    // A partial update must not reset fields to their defaults.
    const given = Object.fromEntries(Object.keys(req.body ?? {}).filter((k) => k in req.valid.body).map((k) => [k, req.valid.body[k]]));
    ok(res, { partner: toPartner(await updatePartner(req, req.valid.params.id, given)) });
});
router.post("/partners/:id/deactivate", allow("partners:manage"), validate({ params: idParam, body: z.object({ reason }) }), async (req, res) => ok(res, { partner: toPartner(await setPartnerActive(req, req.valid.params.id, false, req.valid.body.reason)) }));
router.post("/partners/:id/activate", allow("partners:manage"), validate({ params: idParam }), async (req, res) => ok(res, { partner: toPartner(await setPartnerActive(req, req.valid.params.id, true)) }));
/** An admin adds money to a partner or takes some away; every share is worked out again. */
router.post(
    "/partners/:id/capital",
    allow("partners:manage"),
    validate({ params: idParam, body: z.object({ direction: z.enum(["increase", "decrease"]), amount, reason, date: day }) }),
    async (req, res) => {
        const { partner, entry } = await adjustCapital(req, req.valid.params.id, req.valid.body);
        ok(res, { partner: toPartner(partner), entry: toCapital(entry) }, 201);
    }
);
router.get("/partners/:id/capital", allow("partners:view"), validate({ params: idParam }), async (req, res) => ok(res, { items: await capitalHistory(req.valid.params.id) }));
router.put("/partners/:id/login", allow("partners:manage"), validate({ params: idParam, body: login }), async (req, res) => ok(res, { partner: toPartner(await setPartnerLogin(req, req.valid.params.id, req.valid.body)) }));
router.post("/partners/:id/login/reset", allow("partners:manage"), validate({ params: idParam }), async (req, res) => {
    await resetPartnerPassword(req, req.valid.params.id);
    ok(res, { reset: true });
});
router.get("/partners/:id/statement", allow("partners:view"), validate({ params: idParam, query: z.object({ year }) }), async (req, res) => ok(res, await partnerStatement(req.valid.params.id, { year: req.valid.query.year })));

/* Monthly profit */
router.get("/months/:period", allow("partners:view"), validate({ params: z.object({ period }), query: z.object({ reservePercent: z.string().trim().optional() }) }), async (req, res) => {
    ok(res, await monthView(req.valid.params.period, { reservePercent: percentOrNone(req.valid.query.reservePercent) }));
});
router.post(
    "/months/:period/finalize",
    allow("partners:distribute"),
    validate({ params: z.object({ period }), body: z.object({ reservePercent: z.union([percent, z.literal("")]).optional(), note: text(300).default("") }) }),
    async (req, res) => ok(res, { distribution: toDistribution(await finalizeMonth(req, req.valid.params.period, { reservePercent: percentOrNone(req.valid.body.reservePercent), note: req.valid.body.note })) }, 201)
);

/* Distributions */
router.get("/distributions", allow("partners:view"), validate({ query: z.object({ year, partnerId: optionalId, includeVoided: z.enum(["true", "false"]).default("false") }) }), async (req, res) => {
    const q = req.valid.query;
    ok(res, { items: await listDistributions({ year: q.year, partnerId: q.partnerId, includeVoided: q.includeVoided === "true" }) });
});
router.get("/distributions/:id", allow("partners:view"), validate({ params: idParam }), async (req, res) => ok(res, await getDistribution(req.valid.params.id)));
router.post("/distributions/:id/void", allow("partners:distribute"), validate({ params: idParam, body: z.object({ reason }) }), async (req, res) => ok(res, { distribution: toDistribution(await voidDistribution(req, req.valid.params.id, req.valid.body.reason)) }));
/** A partner's profit stays pending until an admin approves that (part of) it was taken. */
router.post(
    "/distributions/:id/payments",
    allow("partners:pay"),
    validate({
        params: idParam,
        body: z.object({
            partnerId: objectId,
            amount,
            method: z.enum(PAYMENT_METHODS).default(DEFAULT_METHOD),
            paidAt: day,
            reference: text(80).default(""),
            note: text(300).default(""),
            idempotencyKey: z.string().trim().regex(/^[\w-]{8,100}$/).optional(),
        }),
    }),
    async (req, res) => {
        const b = req.valid.body;
        const { payment, replayed } = await recordPayment(req, req.valid.params.id, { ...b, paidAt: b.paidAt ? `${b.paidAt}T12:00:00` : undefined });
        ok(res, { payment: toPayment(payment), replayed }, replayed ? 200 : 201);
    }
);

/* Payments */
router.get(
    "/payments",
    allow("partners:view"),
    validate({ query: z.object({ ...paginationQuery(), partnerId: optionalId, distributionId: optionalId, year, month, includeVoided: z.enum(["true", "false"]).default("true"), method: z.enum([...ALL_METHODS, ""]).default("") }) }),
    async (req, res) => {
        const { page, limit, includeVoided, ...f } = req.valid.query;
        ok(res, await listPayments({ ...f, includeVoided: includeVoided === "true" }, { page, limit }));
    }
);
router.get("/payments/:id", allow("partners:view"), validate({ params: idParam }), async (req, res) => ok(res, await getPayment(req.valid.params.id)));
router.post("/payments/:id/void", allow("partners:pay"), validate({ params: idParam, body: z.object({ reason }) }), async (req, res) => ok(res, { payment: toPayment(await voidPayment(req, req.valid.params.id, req.valid.body.reason)) }));

/* Reports */
router.get("/reports/yearly", allow("partners:view"), validate({ query: z.object({ year: z.coerce.number().int().min(2000).max(2100), partnerId: optionalId }) }), async (req, res) => ok(res, await yearlyReport(req.valid.query)));

export default router;
