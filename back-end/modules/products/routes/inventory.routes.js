import { Router } from "express";
import mongoose from "mongoose";
import { badRequest } from "../../../utils/AppError.js";
import { z } from "zod";
import { requireAuth } from "../../../middleware/auth.js";
import { validate } from "../../../middleware/validate.js";
import { allow, assertCan, stockOperationPermissions, visibility } from "../services/authz.js";
import { ok } from "../services/common.js";
import { openPackage, planOperation, planReversal, reverseMovement, stockIn, stockOut } from "../services/inventory.service.js";
import { listBatches, listMovements, listProducts } from "../services/query.service.js";
import { toMovement } from "../services/serializers.js";
import { adjustBody, batchesQuery, idParam, movementsQuery, openBody, pageQuery, receiveBody, removeBody } from "./schemas.js";

/**
 * /api/inventory — stock operations and inventory views.
 * Each operation: validate → plan (find product/level, classify whole vs partial) → authorize with
 * the CURRENT permissions → run in a transaction (inventory.service).
 */
const router = Router();
router.use(requireAuth);

const respond = async (req, res, result, status = 201) => ok(res, { movement: toMovement(result.movement, visibility(req.user)), replayed: Boolean(result.replayed) }, result.replayed ? 200 : status);

async function authorizeOperation(req, type, plan) {
    await assertCan(req, stockOperationPermissions(type, plan.kind), { action: `stock.${type.toLowerCase()}`, product: plan.product, notes: `${plan.kind} ${plan.level.levelName}` });
}

router.post("/receive", validate({ body: receiveBody }), async (req, res) => {
    const plan = await planOperation(req.valid.body);
    await authorizeOperation(req, "STOCK_RECEIPT", plan);
    const body = { ...req.valid.body };
    if (body.supplierId) {
        // Read directly so this module works without the Suppliers module; an unknown id is refused.
        const sup = await mongoose.connection.db.collection("suppliers").findOne({ _id: new mongoose.Types.ObjectId(body.supplierId) }, { projection: { name: 1 } });
        if (!sup) throw badRequest("Choose a supplier from the list", { fields: { supplierId: "Unknown supplier" } });
        body.supplierName = sup.name;
    } else if (!body.supplierName) {
        // No supplier given: link the stock to the system "Unknown Supplier" (when the Suppliers module has it).
        const unknown = await mongoose.connection.db.collection("suppliers").findOne({ systemKey: "unknown-supplier" }, { projection: { name: 1 } });
        if (unknown) Object.assign(body, { supplierId: String(unknown._id), supplierName: unknown.name });
    }
    await respond(req, res, await stockIn(req, plan, { ...body, type: "STOCK_RECEIPT" }));
});

router.post("/return", validate({ body: receiveBody.omit({ totalCost: true }) }), async (req, res) => {
    const plan = await planOperation(req.valid.body);
    await authorizeOperation(req, "STOCK_RETURN", plan);
    await respond(req, res, await stockIn(req, plan, { ...req.valid.body, type: "STOCK_RETURN" }));
});

router.post("/remove", validate({ body: removeBody }), async (req, res) => {
    const plan = await planOperation(req.valid.body);
    await authorizeOperation(req, "STOCK_REMOVAL", plan);
    await respond(req, res, await stockOut(req, plan, { ...req.valid.body, type: "STOCK_REMOVAL" }));
});

router.post("/adjust", validate({ body: adjustBody }), async (req, res) => {
    const { direction, ...body } = req.valid.body;
    const type = direction === "in" ? "STOCK_ADJUSTMENT_IN" : "STOCK_ADJUSTMENT_OUT";
    const plan = await planOperation(body);
    await authorizeOperation(req, type, plan);
    const result = direction === "in" ? await stockIn(req, plan, { ...body, type }) : await stockOut(req, plan, { ...body, type });
    await respond(req, res, result);
});

router.post("/open", validate({ body: openBody }), async (req, res) => {
    const plan = await planOperation(req.valid.body);
    await authorizeOperation(req, "PACKAGE_OPEN", plan);
    await respond(req, res, await openPackage(req, plan, req.valid.body));
});

router.post("/movements/:id/reverse", validate({ params: idParam, body: z.object({ notes: z.string().trim().min(3, "Explain why this is being reversed").max(500) }) }), async (req, res) => {
    const plan = await planReversal(req.valid.params.id);
    await assertCan(req, stockOperationPermissions("REVERSAL", plan.kind), { action: "stock.reversal", product: plan.product });
    await respond(req, res, await reverseMovement(req, plan, req.valid.body));
});

/* Views ------------------------------------------------------------------------------------- */

router.get("/batches", allow("products:view", "inventory:view-batches"), validate({ query: batchesQuery }), async (req, res) => {
    const { page, limit, ...filters } = req.valid.query;
    ok(res, await listBatches(filters, visibility(req.user), { page, limit }));
});

router.get("/movements", allow("products:view", "inventory:view-movements"), validate({ query: movementsQuery }), async (req, res) => {
    const { page, limit, ...filters } = req.valid.query;
    ok(res, await listMovements(filters, visibility(req.user), { page, limit }));
});

router.get(
    "/low-stock",
    allow("products:view", "inventory:view-stock"),
    validate({ query: z.object({ ...pageQuery, status: z.enum(["low", "out"]).default("low") }) }),
    async (req, res) => {
        const { page, limit, status } = req.valid.query;
        ok(res, await listProducts({ archived: "active", stock: status, sort: "stock" }, visibility(req.user), { page, limit }));
    }
);

router.get(
    "/expiring",
    allow("products:view", "inventory:view-batches"),
    validate({ query: z.object({ ...pageQuery, status: z.enum(["expiring", "expired"]).default("expiring") }) }),
    async (req, res) => {
        const { page, limit, status } = req.valid.query;
        ok(res, await listBatches({ status }, visibility(req.user), { page, limit }));
    }
);

export default router;
