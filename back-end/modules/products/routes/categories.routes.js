import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRecentAuth } from "../../../middleware/auth.js";
import { audit } from "../../../services/audit.service.js";
import { validate } from "../../../middleware/validate.js";
import { can } from "../../../config/permissions.js";
import { AppError, badRequest, conflict, notFound } from "../../../utils/AppError.js";
import { cleanName, normalizeName } from "../lib/names.js";
import { Category, Product } from "../models/product.model.js";
import { allow } from "../services/authz.js";
import { displayName, inTransaction, ok, recordActivity } from "../services/common.js";
import { idParam } from "./schemas.js";

/**
 * /api/product-categories
 *
 * Deleting a category moves it to the Recycle Bin (restorable) — there is no "archive" any more.
 *   delete     categories:manage. Every product must keep a category, so products still in it are moved
 *              to another category first (`moveTo`), in the same transaction.
 *   restore    categories:manage.
 *   permanent  products:purge (super admin): only from the Recycle Bin, with the name typed back, and only
 *              when no product at all (not even one in the Recycle Bin) still belongs to it.
 */
const router = Router();
router.use(requireAuth);

const serialize = (c, counts = new Map()) => ({
    id: String(c._id),
    name: c.name,
    isArchived: c.isArchived,
    inRecycleBin: c.isArchived,
    productCount: counts.get(String(c._id)) ?? 0,
    deletedAt: c.archivedAt ?? null,
    deletedBy: c.archivedByName ? { name: c.archivedByName } : null,
});
const nameField = z.string().trim().min(2, "Enter a category name").max(60);
const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Unknown category");

const activeCounts = async () => new Map((await Product.aggregate([{ $match: { isArchived: false, category: { $ne: null } } }, { $group: { _id: "$category", n: { $sum: 1 } } }])).map((c) => [String(c._id), c.n]));

router.get("/", allow("products:view"), validate({ query: z.object({ includeArchived: z.enum(["true", "false"]).default("false") }) }), async (req, res) => {
    const q = req.valid.query.includeArchived === "true" ? {} : { isArchived: false };
    const [list, counts] = await Promise.all([Category.find(q).sort({ name: 1 }).lean(), activeCounts()]);
    ok(res, { items: list.map((c) => serialize(c, counts)) });
});

/** Deleted categories, newest first, with how many deleted products still belong to each. */
router.get("/recycle-bin", allow("products:view"), async (req, res) => {
    if (!["categories:manage", "products:purge"].some((p) => can(req.user, p))) throw new AppError(403, "FORBIDDEN", "You don't have permission to see deleted categories.");
    const list = await Category.find({ isArchived: true }).sort({ archivedAt: -1, updatedAt: -1 }).lean();
    const inBin = new Map((await Product.aggregate([{ $match: { category: { $in: list.map((c) => c._id) } } }, { $group: { _id: "$category", n: { $sum: 1 } } }])).map((c) => [String(c._id), c.n]));
    ok(res, { items: list.map((c) => ({ ...serialize(c), productCount: inBin.get(String(c._id)) ?? 0 })) });
});

async function assertUnique(name, excludeId) {
    const existing = await Category.findOne({ normalizedName: normalizeName(name), ...(excludeId ? { _id: { $ne: excludeId } } : {}) }).lean();
    if (existing) throw new AppError(409, "DUPLICATE_CATEGORY", `“${existing.name}” already exists${existing.isArchived ? " in the Recycle Bin — restore it instead" : ""}.`, { fields: { name: "This category already exists" } });
}

router.post("/", allow("products:view", "categories:manage"), validate({ body: z.object({ name: nameField }) }), async (req, res) => {
    const name = cleanName(req.valid.body.name);
    await assertUnique(name);
    const c = await Category.create({ name, normalizedName: normalizeName(name) });
    await recordActivity(req, { action: "category.create", newValue: { name } });
    ok(res, { category: serialize(c) }, 201);
});

/** Rename. (Deleting and restoring have their own routes.) */
router.patch("/:id", allow("products:view", "categories:manage"), validate({ params: idParam, body: z.object({ name: nameField }) }), async (req, res) => {
    const c = await Category.findById(req.valid.params.id);
    if (!c) throw notFound("Category not found");
    const before = { name: c.name };
    const name = cleanName(req.valid.body.name);
    await assertUnique(name, c._id);
    c.name = name;
    c.normalizedName = normalizeName(name);
    await c.save();
    await recordActivity(req, { action: "category.update", previousValue: before, newValue: { name: c.name } });
    ok(res, { category: serialize(c) });
});

/** Move to the Recycle Bin. Products still in it go to `moveTo` first (required when there are any). */
router.post(
    "/:id/delete",
    allow("products:view", "categories:manage"),
    validate({ params: idParam, body: z.object({ moveTo: objectId.optional().or(z.literal("").transform(() => undefined)), confirmText: z.literal("DELETE", { message: "Type DELETE to confirm" }) }) }),
    async (req, res) => {
        const { moveTo } = req.valid.body;
        const out = await inTransaction(async (session) => {
            const c = await Category.findById(req.valid.params.id).session(session);
            if (!c) throw notFound("Category not found");
            if (c.isArchived) throw conflict("This category is already in the Recycle Bin.");
            const products = await Product.find({ category: c._id, isArchived: false }, { productName: 1 }).session(session).lean();
            let target = null;
            if (products.length) {
                if (!moveTo) throw new AppError(409, "CATEGORY_HAS_PRODUCTS", `${products.length} product(s) are still in “${c.name}”. Choose another category to move them to first.`, { productCount: products.length, fields: { moveTo: "Choose where to move its products" } });
                if (String(moveTo) === String(c._id)) throw badRequest("Choose a different category to move the products to", { fields: { moveTo: "Choose a different category" } });
                target = await Category.findOne({ _id: moveTo, isArchived: false }).session(session);
                if (!target) throw badRequest("Choose an existing category to move the products to", { fields: { moveTo: "Unknown category" } });
                await Product.updateMany({ _id: { $in: products.map((p) => p._id) } }, { $set: { category: target._id, updatedBy: req.user._id }, $inc: { __v: 1 } }, { session });
                for (const p of products) {
                    await recordActivity(req, { action: "product.category.change", product: p._id, productName: p.productName, previousValue: { category: c.name }, newValue: { category: target.name }, notes: `“${c.name}” was deleted` }, { session });
                }
            }
            c.isArchived = true;
            c.archivedAt = new Date();
            c.archivedBy = req.user._id;
            c.archivedByName = displayName(req.user);
            await c.save({ session });
            await recordActivity(req, { action: "category.delete", previousValue: { name: c.name, inRecycleBin: false }, newValue: { inRecycleBin: true, movedProducts: products.length, movedTo: target?.name ?? null } }, { session });
            return { category: serialize(c), movedProducts: products.length, movedTo: target ? { id: String(target._id), name: target.name } : null };
        });
        ok(res, out);
    }
);

router.post("/:id/restore", allow("products:view", "categories:manage"), validate({ params: idParam }), async (req, res) => {
    const c = await Category.findById(req.valid.params.id);
    if (!c) throw notFound("Category not found — it may have been deleted permanently.");
    if (!c.isArchived) throw conflict("This category isn't in the Recycle Bin.");
    c.isArchived = false;
    c.archivedAt = null;
    c.archivedBy = null;
    c.archivedByName = null;
    await c.save();
    await recordActivity(req, { action: "category.restore", previousValue: { name: c.name, inRecycleBin: true }, newValue: { inRecycleBin: false } });
    ok(res, { category: serialize(c, await activeCounts()) });
});

/** Super admin only — gone for good. The name must be typed back; nothing may still belong to it. */
router.post(
    "/:id/purge",
    allow("products:purge"),
    requireRecentAuth,
    validate({ params: idParam, body: z.object({ confirmText: z.literal("PERMANENTLY DELETE", { message: "Type PERMANENTLY DELETE to confirm" }) }) }),
    async (req, res) => {
        const c = await Category.findById(req.valid.params.id).lean();
        if (!c) throw notFound("Category not found — it may already have been deleted permanently.");
        if (!c.isArchived) throw conflict("Move this category to the Recycle Bin first.");
        const still = await Product.countDocuments({ category: c._id });
        if (still) throw new AppError(409, "CATEGORY_IN_USE", `${still} deleted product(s) in the Recycle Bin still belong to “${c.name}”. Delete those products permanently first, or restore the category.`, { productCount: still });
        const r = await Category.deleteOne({ _id: c._id, isArchived: true });
        if (r.deletedCount !== 1) throw conflict("This category was restored or deleted meanwhile.");
        await recordActivity(req, { action: "category.purge", previousValue: { name: c.name, deletedAt: c.archivedAt, deletedBy: c.archivedByName }, newValue: { permanentlyDeleted: true } });
        await audit(req, "security.purge", { meta: { kind: "category", id: String(c._id), name: c.name } });
        ok(res, { deleted: { id: String(c._id), name: c.name } });
    }
);

export default router;
