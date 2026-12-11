import mongoose from "mongoose";
import { logger } from "../../../utils/logger.js";
import { AppError, conflict, notFound } from "../../../utils/AppError.js";
import { Category, Product } from "../models/product.model.js";
import { recordActivity } from "./common.js";
import { purgeProduct } from "./product.service.js";
import { RECYCLE_BIN_DAYS, autoDeleteAt } from "../lib/recycleBin.js";

/**
 * The Recycle Bin empties itself: anything deleted more than 30 days ago is deleted permanently, by
 * the same rules as the super admin's "Delete permanently". A product that still has stock, or is on a
 * pending invoice or order request, stays until that is sorted out (stock is never silently written
 * off); a category stays while deleted products still belong to it. The activity history records each
 * one as done automatically.
 */
const DAY = 86_400_000;
export { RECYCLE_BIN_DAYS, autoDeleteAt };

/** Remove a category from the Recycle Bin for good. Nothing at all may still belong to it. */
export async function purgeCategory(req, categoryId) {
    const c = await Category.findById(categoryId).lean();
    if (!c) throw notFound("Category not found — it may already have been deleted permanently.");
    if (!c.isArchived) throw conflict("Move this category to the Recycle Bin first.");
    const still = await Product.countDocuments({ category: c._id });
    if (still) throw new AppError(409, "CATEGORY_IN_USE", `${still} deleted product(s) in the Recycle Bin still belong to “${c.name}”. Delete those products permanently first, or restore the category.`, { productCount: still });
    const r = await Category.deleteOne({ _id: c._id, isArchived: true });
    if (r.deletedCount !== 1) throw conflict("This category was restored or deleted meanwhile.");
    await recordActivity(req, { action: "category.purge", previousValue: { name: c.name, deletedAt: c.archivedAt, deletedBy: c.archivedByName }, newValue: { permanentlyDeleted: true }, notes: req.automatic ? AUTO_NOTE : undefined });
    return c;
}

const AUTO_NOTE = `Deleted automatically after ${RECYCLE_BIN_DAYS} days in the Recycle Bin`;

/** A stand-in request for the job: the activity is recorded against whoever deleted the item. */
async function systemRequest(deletedBy) {
    let actor = deletedBy;
    if (!actor) actor = (await mongoose.connection.db.collection("users").findOne({ role: "super_admin" }, { projection: { _id: 1 } }))?._id;
    if (!actor) return null;
    return { user: { _id: actor, firstName: "Automatic" }, ip: null, get: () => "", automatic: true };
}

/** One pass of the job. Each item on its own, so one that can't go never blocks the others. */
export async function emptyExpiredRecycleBin(now = new Date()) {
    const before = new Date(now.getTime() - RECYCLE_BIN_DAYS * DAY);
    const result = { products: 0, categories: 0, kept: 0 };
    const products = await Product.find({ isArchived: true, archivedAt: { $lt: before } }).select("_id productName archivedBy").lean();
    for (const p of products) {
        try {
            const req = await systemRequest(p.archivedBy);
            if (!req) continue;
            await purgeProduct(req, p._id, { notes: AUTO_NOTE });
            result.products++;
        } catch (err) {
            if (err instanceof AppError && err.status < 500) result.kept++;
            else logger.error("Emptying the Recycle Bin failed for a product", { err, product: p.productName });
        }
    }
    const categories = await Category.find({ isArchived: true, archivedAt: { $lt: before } }).select("_id name archivedBy").lean();
    for (const c of categories) {
        try {
            const req = await systemRequest(c.archivedBy);
            if (!req) continue;
            await purgeCategory(req, c._id);
            result.categories++;
        } catch (err) {
            if (err instanceof AppError && err.status < 500) result.kept++;
            else logger.error("Emptying the Recycle Bin failed for a category", { err, category: c.name });
        }
    }
    if (result.products || result.categories) logger.info(`Recycle Bin: deleted ${result.products} product(s) and ${result.categories} categor(ies) older than ${RECYCLE_BIN_DAYS} days`);
    return result;
}

/** Check hourly while the server runs. */
export function startRecycleBinScheduler() {
    const tick = () => emptyExpiredRecycleBin().catch((err) => logger.error("Recycle Bin cleanup failed", { err }));
    setTimeout(tick, 45_000).unref();
    setInterval(tick, 3_600_000).unref();
}
