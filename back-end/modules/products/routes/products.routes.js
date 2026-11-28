import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRecentAuth } from "../../../middleware/auth.js";
import { audit } from "../../../services/audit.service.js";
import { uploadSingle } from "../../../middleware/upload.js";
import { fields, validate } from "../../../middleware/validate.js";
import { AppError, badRequest, notFound } from "../../../utils/AppError.js";
import { CURRENCY, PRICE_DECIMALS, priceFromMinor } from "../lib/money.js";
import { toBaseUnits } from "../lib/packaging.js";
import { Product } from "../models/product.model.js";
import { ProductSettings } from "../models/inventory.model.js";
import { can } from "../../../config/permissions.js";
import { allow, assertCan, visibility } from "../services/authz.js";
import { getSettings, ok, recordActivity } from "../services/common.js";
import { createProduct, deleteProduct, purgeProduct, findSimilarProducts, removeImage, restoreProduct, setImage, updateProduct } from "../services/product.service.js";
import { dashboard, getProduct, listActivity, listProducts, lookupBarcode } from "../services/query.service.js";
import { activityQuery, bool, createProductBody, idParam, productListQuery, updateProductBody } from "./schemas.js";

/** /api/products — catalogue, search, barcode lookup, archive/restore, images, settings. */
const router = Router();
router.use(requireAuth);

const detail = (req, id) => getProduct(id, visibility(req.user));

/* Static routes first (before /:id) ---------------------------------------------------------- */

router.get("/", allow("products:view"), validate({ query: productListQuery }), async (req, res) => {
    const { page, limit, ...filters } = req.valid.query;
    if (filters.archived !== "active") assertBinAccess(req);
    if (filters.stock !== "all") await assertCan(req, ["inventory:view-stock"], { action: "products.list.stock" });
    ok(res, await listProducts(filters, visibility(req.user), { page, limit }));
});

/** The Recycle Bin is for whoever may delete, restore or (super admin) permanently delete. */
function assertBinAccess(req) {
    if (!["products:delete", "products:restore", "products:purge"].some((p) => can(req.user, p))) throw new AppError(403, "FORBIDDEN", "You don't have permission to open the Recycle Bin.");
}

router.get("/recycle-bin", allow("products:view"), validate({ query: productListQuery }), async (req, res) => {
    assertBinAccess(req);
    const { page, limit, ...filters } = req.valid.query;
    ok(res, await listProducts({ ...filters, archived: "archived", sort: "deleted" }, visibility(req.user), { page, limit }));
});

router.get("/summary", allow("products:view"), async (req, res) => {
    ok(res, await dashboard(visibility(req.user)));
});

// Any signed-in user, customers included: every amount on screen is formatted with this currency.
router.get("/meta", async (req, res) => {
    const settings = await getSettings();
    ok(res, { currency: CURRENCY, priceDecimals: PRICE_DECIMALS, costDecimals: 4, expiryWarningDays: settings.expiryWarningDays });
});

router.put("/settings", allow("products:settings"), validate({ body: z.object({ expiryWarningDays: z.coerce.number().int().min(1).max(365) }) }), async (req, res) => {
    const before = await getSettings();
    const after = await ProductSettings.findOneAndUpdate({ _id: "settings" }, { $set: { expiryWarningDays: req.valid.body.expiryWarningDays } }, { returnDocument: "after", upsert: true }).lean();
    await recordActivity(req, { action: "products.settings.update", previousValue: { expiryWarningDays: before.expiryWarningDays }, newValue: { expiryWarningDays: after.expiryWarningDays } });
    ok(res, { expiryWarningDays: after.expiryWarningDays });
});

router.get(
    "/duplicate-check",
    allow("products:view"),
    validate({ query: z.object({ name: z.string().trim().max(120).default(""), excludeId: fields.objectId.optional() }) }),
    async (req, res) => {
        const { exact, similar } = await findSimilarProducts(req.valid.query.name, { excludeId: req.valid.query.excludeId });
        ok(res, { exact, similar });
    }
);

router.get("/barcode/:code", allow("products:view"), validate({ params: z.object({ code: z.string().trim().min(1).max(64) }) }), async (req, res) => {
    ok(res, await lookupBarcode(req.valid.params.code, visibility(req.user)));
});

/**
 * Price quote — only employees allowed to sell (sales:sell) get a price.
 */
router.get(
    "/quote",
    allow("products:view"),
    validate({
        query: z.object({
            barcode: z.string().trim().max(64).optional(),
            productId: fields.objectId.optional(),
            levelId: fields.objectId.optional(),
            quantity: z.coerce.number().int().positive().max(1_000_000).default(1),
        }),
    }),
    async (req, res) => {
        const { barcode, productId, levelId, quantity } = req.valid.query;
        await assertCan(req, ["sales:sell"], { action: "sales.quote" });
        const product = barcode ? await Product.findOne({ barcodes: barcode }).lean() : productId ? await Product.findById(productId).lean() : null;
        if (!product) throw notFound("Product not found");
        if (product.isArchived) throw new AppError(409, "PRODUCT_ARCHIVED", "This product is in the Recycle Bin.");
        const level = product.levels.find((l) => (barcode ? l.barcode === barcode : String(l._id) === String(levelId)));
        if (!level) throw badRequest("Choose a packaging level");
        const unit = level.wholesalePrice;
        const out = {
            product: { id: String(product._id), productName: product.productName },
            level: { id: String(level._id), levelName: level.levelName, conversionToBaseUnit: level.conversionToBaseUnit },
            quantity,
            quantityBase: toBaseUnits(quantity, level),
            unitPrice: priceFromMinor(unit),
            total: priceFromMinor(unit * quantity),
            currency: CURRENCY,
        };
        if (visibility(req.user).stock) {
            const p = await detail(req, product._id);
            out.availableBase = p.stock.quantity;
        }
        ok(res, out);
    }
);

router.post("/", validate({ body: createProductBody }), async (req, res) => {
    const product = await createProduct(req, req.valid.body);
    ok(res, { product: await detail(req, product._id) }, 201);
});

/* Single product ---------------------------------------------------------------------------- */

router.get("/:id", allow("products:view"), validate({ params: idParam }), async (req, res) => {
    ok(res, { product: await detail(req, req.valid.params.id) });
});

router.patch("/:id", validate({ params: idParam, body: updateProductBody }), async (req, res) => {
    const { changed, impact } = await updateProduct(req, req.valid.params.id, req.valid.body);
    ok(res, { product: await detail(req, req.valid.params.id), changed, impact });
});

/** Stage 1: move to the Recycle Bin (warns first when there is stock or history). */
router.post(
    "/:id/delete",
    allow("products:view", "products:delete"),
    validate({ params: idParam, body: z.object({ confirm: bool.default(false), confirmText: z.literal("DELETE", { message: "Type DELETE to confirm" }), notes: z.string().trim().max(500).default("") }) }),
    async (req, res) => {
        await deleteProduct(req, req.valid.params.id, req.valid.body);
        ok(res, { product: await detail(req, req.valid.params.id) });
    }
);

/** Stage 2: super admin only — gone for good. The product's name must be typed back. */
router.post(
    "/:id/purge",
    allow("products:purge"),
    requireRecentAuth,
    validate({ params: idParam, body: z.object({ confirmText: z.literal("PERMANENTLY DELETE", { message: "Type PERMANENTLY DELETE to confirm" }), notes: z.string().trim().max(500).default("") }) }),
    async (req, res) => {
        const deleted = await purgeProduct(req, req.valid.params.id, req.valid.body);
        await audit(req, "security.purge", { meta: { kind: "product", id: deleted.id, name: deleted.productName } });
        ok(res, { deleted });
    }
);

router.post("/:id/restore", allow("products:view", "products:restore"), validate({ params: idParam }), async (req, res) => {
    await restoreProduct(req, req.valid.params.id);
    ok(res, { product: await detail(req, req.valid.params.id) });
});

const imageUpload = uploadSingle({ maxBytes: 5 * 1024 * 1024 });

router.post("/:id/image", allow("products:view", "products:images"), imageUpload, validate({ params: idParam }), async (req, res) => {
    if (!req.file) throw badRequest("Choose an image to upload");
    await setImage(req, req.valid.params.id, req.file.buffer);
    ok(res, { product: await detail(req, req.valid.params.id) });
});

router.delete("/:id/image", allow("products:view", "products:images"), validate({ params: idParam }), async (req, res) => {
    await removeImage(req, req.valid.params.id);
    ok(res, { product: await detail(req, req.valid.params.id) });
});

const levelParams = z.object({ id: fields.objectId, levelId: fields.objectId });

router.post("/:id/levels/:levelId/image", allow("products:view", "products:images"), imageUpload, validate({ params: levelParams }), async (req, res) => {
    if (!req.file) throw badRequest("Choose an image to upload");
    await setImage(req, req.valid.params.id, req.file.buffer, { levelId: req.valid.params.levelId });
    ok(res, { product: await detail(req, req.valid.params.id) });
});

router.delete("/:id/levels/:levelId/image", allow("products:view", "products:images"), validate({ params: levelParams }), async (req, res) => {
    await removeImage(req, req.valid.params.id, { levelId: req.valid.params.levelId });
    ok(res, { product: await detail(req, req.valid.params.id) });
});

/** Employee activity relevant to one product. */
router.get("/:id/activity", allow("products:view", "inventory:view-movements"), validate({ params: idParam, query: activityQuery }), async (req, res) => {
    const { page, limit, action, status } = req.valid.query;
    ok(res, await listActivity({ productId: req.valid.params.id, action, status }, { page, limit }));
});

export default router;
