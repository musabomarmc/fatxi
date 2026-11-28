import { z } from "zod";
import { fields } from "../../../middleware/validate.js";
import { MOVEMENT_TYPES, REASON_CODES } from "../models/inventory.model.js";

/** Shared request schemas for the Products module (zod parses into primitives before any query). */

export const pageQuery = {
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    limit: z.coerce.number().int().min(5).max(100).default(20),
};

export const idParam = z.object({ id: fields.objectId });
export const optionalId = fields.objectId.optional().or(z.literal("").transform(() => undefined));
export const bool = z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]);

/** Decimal amount as a number or numeric string; scale/decimal rules are applied by lib/money.js. */
export const amount = z.union([z.number().nonnegative("Must be 0 or more").finite(), z.string().trim().regex(/^\d+(\.\d+)?$/, "Enter a valid amount")]);

export const quantity = z.coerce.number({ error: "Enter a quantity" }).int("Use a whole number — enter loose items in the smallest unit").positive("Must be more than 0").max(1_000_000_000);

/** "YYYY-MM-DD" → end of that day (UTC): stock is usable through its expiry date. */
export const expiryDate = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the format YYYY-MM-DD")
    .transform((d) => new Date(`${d}T23:59:59.999Z`))
    .refine((d) => !Number.isNaN(d.getTime()), "Invalid date");

const text = (max) => z.string().trim().max(max);

export const levelInput = z.object({
    id: fields.objectId.optional(),
    levelName: z.string().trim().min(1, "Name this level").max(40),
    conversionQuantity: z.coerce.number().optional(),
    barcode: z
        .string()
        .trim()
        .max(64)
        .regex(/^[\w\-.]*$/, "Use letters, numbers, dashes or dots")
        .optional()
        .nullable(),
    wholesalePrice: amount.optional().default(0),
    // Omitted = keep the saved cost (people who cannot see costs never wipe them).
    costPrice: amount.optional(),
});

const productFields = {
    productName: z.string().trim().min(2, "Enter a product name").max(120),
    keywords: z.array(z.string().trim().max(40)).max(30).default([]),
    // Every product belongs to a category.
    categoryId: z.string({ error: "Choose a category" }).trim().min(1, "Choose a category").pipe(fields.objectId),
    description: text(2000).default(""),
    minimumStockQuantity: z.coerce.number().int("Use a whole number").min(0).max(1_000_000_000).default(0),
    tracksExpiry: z.boolean().default(true),
    levels: z.array(levelInput).min(1, "Add at least one packaging level").max(8),
};

export const createProductBody = z.object({ ...productFields, confirmSimilar: z.boolean().default(false) });

export const updateProductBody = z
    .object({
        productName: productFields.productName.optional(),
        keywords: z.array(z.string().trim().max(40)).max(30).optional(),
        categoryId: z.string({ error: "Choose a category" }).trim().min(1, "Choose a category").pipe(fields.objectId).optional(),
        description: text(2000).optional(),
        minimumStockQuantity: z.coerce.number().int("Use a whole number").min(0).max(1_000_000_000).optional(),
        tracksExpiry: z.boolean().optional(),
        levels: productFields.levels.optional(),
        version: z.number().int().min(0).optional(),
        confirmSimilar: z.boolean().default(false),
        confirmPackagingChange: z.boolean().default(false),
    })
    .strip();

export const productListQuery = z.object({
    ...pageQuery,
    search: text(100).default(""),
    barcode: text(64).default(""),
    categoryId: optionalId,
    stock: z.enum(["all", "ok", "low", "out"]).default("all"),
    expiry: z.enum(["all", "expired", "expiring"]).default("all"),
    archived: z.enum(["active", "archived", "all"]).default("active"),
    sort: z.enum(["name", "-name", "-updated", "-created", "stock", "-stock", "expiry"]).default("name"),
});

const stockBase = {
    productId: fields.objectId,
    levelId: fields.objectId,
    quantity,
    referenceNumber: text(60).default(""),
    notes: text(500).default(""),
    idempotencyKey: z.string().trim().regex(/^[\w-]{8,80}$/).optional(),
};

export const receiveBody = z.object({
    ...stockBase,
    unitCost: amount.optional(),
    totalCost: amount.optional(),
    expiresAt: expiryDate.optional().nullable(),
    supplierName: text(120).default(""),
    supplierId: fields.objectId.optional(), // a supplier from the Suppliers list (its saved name is used)
});

export const removeBody = z.object({
    ...stockBase,
    reasonCode: z.enum(REASON_CODES).optional(),
    batchId: fields.objectId.optional(),
});

export const adjustBody = z.object({
    ...stockBase,
    direction: z.enum(["in", "out"]),
    reasonCode: z.enum(REASON_CODES, { error: "Choose a reason" }),
    unitCost: amount.optional(),
    expiresAt: expiryDate.optional().nullable(),
    batchId: fields.objectId.optional(),
});

export const openBody = z.object({ productId: fields.objectId, levelId: fields.objectId, quantity, notes: text(500).default("") });

export const batchesQuery = z.object({ ...pageQuery, productId: optionalId, status: z.enum(["all", "active", "depleted", "expired", "expiring"]).default("active") });

export const movementsQuery = z.object({
    ...pageQuery,
    productId: optionalId,
    actorId: optionalId,
    type: z.enum([...MOVEMENT_TYPES, ""]).default("").transform((v) => v || undefined),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}/).optional(),
});

export const activityQuery = z.object({
    ...pageQuery,
    productId: optionalId,
    actorId: optionalId,
    targetUserId: optionalId,
    action: text(60).default(""),
    status: z.enum(["all", "success", "denied", "failed"]).default("all"),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("").transform(() => undefined)),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("").transform(() => undefined)),
});
