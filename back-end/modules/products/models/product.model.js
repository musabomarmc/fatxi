import mongoose from "mongoose";

const { ObjectId } = mongoose.Schema.Types;

/**
 * A packaging level. Levels are embedded in the product (they have no life of their own) but each
 * keeps a stable _id, so movements and batches can reference the exact level they used.
 * Ordered smallest (levelOrder 0 = base unit) → largest. Prices are in the currency's minor unit.
 * conversionToBaseUnit / levelQuantityName / levelOrder are derived by the server — never client input.
 * There is deliberately NO quantity field here: stock lives only in inventory_balances (base units).
 */
const levelSchema = new mongoose.Schema({
    levelName: { type: String, required: true, trim: true, maxlength: 40 },
    levelQuantityName: { type: String, default: null }, // what one of this level contains, e.g. "Piece"
    conversionQuantity: { type: Number, required: true, min: 1 }, // units of the next smaller level
    conversionToBaseUnit: { type: Number, required: true, min: 1 },
    levelOrder: { type: Number, required: true, min: 0 },
    barcode: { type: String, default: null, trim: true, maxlength: 64 },
    wholesalePrice: { type: Number, default: 0, min: 0 },
    // Cost of one of this packaging, in COST UNITS (1/10,000). Entered only for the biggest level;
    // smaller levels are derived from it (unrounded) — see lib/packaging.js deriveCosts.
    costPrice: { type: Number, default: 0, min: 0 },
    image: { type: ObjectId, ref: "files", default: null },
});

/** A level removed from the chain after history referenced it — kept so old records stay explainable. */
const retiredLevelSchema = new mongoose.Schema({
    levelName: String,
    conversionToBaseUnit: Number,
    retiredAt: { type: Date, default: Date.now },
    retiredBy: { type: ObjectId, ref: "users" },
});

const productSchema = new mongoose.Schema(
    {
        productName: { type: String, required: true, trim: true, maxlength: 120 },
        normalizedName: { type: String, required: true }, // duplicate prevention (see lib/names.js)
        compactName: { type: String, required: true },
        nameTokens: { type: [String], default: [] },
        publicImage: { type: ObjectId, ref: "files", default: null },
        keywords: { type: [String], default: [] },
        category: { type: ObjectId, ref: "product_categories", default: null },
        description: { type: String, maxlength: 2000, default: "" },
        minimumStockQuantity: { type: Number, default: 0, min: 0 }, // base units; 0 disables low-stock alerts
        tracksExpiry: { type: Boolean, default: true },
        levels: { type: [levelSchema], default: [] },
        retiredLevels: { type: [retiredLevelSchema], default: [] },
        barcodes: { type: [String], default: [] }, // derived from levels; carries the global unique index

        // Recycle Bin (the fields keep their old "archived" names): true = deleted, restorable.
        isArchived: { type: Boolean, default: false },
        archivedAt: { type: Date, default: null }, // when it was deleted
        archivedBy: { type: ObjectId, ref: "users", default: null }, // who deleted it
        archivedByName: { type: String, default: null },
        // Stock at the moment of deletion (base units / cost units). The stock itself is untouched.
        deletedStock: { type: { quantity: Number, value: Number }, default: null, _id: false },
        createdBy: { type: ObjectId, ref: "users" },
        updatedBy: { type: ObjectId, ref: "users" },
    },
    { timestamps: true, optimisticConcurrency: true, collection: "products" }
);

productSchema.pre("validate", function () {
    this.barcodes = this.levels.map((l) => l.barcode).filter(Boolean);
});

productSchema.index({ normalizedName: 1 }, { unique: true });
// Barcodes are unique across ALL products (archived ones keep theirs reserved). Only documents
// that have at least one barcode are indexed, so products without barcodes never collide.
productSchema.index({ barcodes: 1 }, { unique: true, partialFilterExpression: { barcodes: { $type: "string" } } });
productSchema.index({ nameTokens: 1 });
productSchema.index({ compactName: 1 });
productSchema.index({ category: 1, isArchived: 1 });
productSchema.index({ isArchived: 1, productName: 1 });
productSchema.index({ keywords: 1 });

export const Product = mongoose.model("products", productSchema);

const categorySchema = new mongoose.Schema(
    {
        name: { type: String, required: true, trim: true, maxlength: 60 },
        normalizedName: { type: String, required: true },
        // Recycle Bin (the field keeps its old "archived" name): true = deleted, restorable.
        isArchived: { type: Boolean, default: false },
        archivedAt: { type: Date, default: null }, // when it was deleted
        archivedBy: { type: mongoose.Schema.Types.ObjectId, ref: "users", default: null },
        archivedByName: { type: String, default: null },
    },
    { timestamps: true, collection: "product_categories" }
);
categorySchema.index({ normalizedName: 1 }, { unique: true });

export const Category = mongoose.model("product_categories", categorySchema);
