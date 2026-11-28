// Permanent system records: "Walking Customer" (walk-in sales, always paid in full) and "Unknown
// Supplier" (goods whose supplier isn't known). Idempotent: an existing record (matched by its
// systemKey) is left alone, so running it again never creates a duplicate. If no administrator
// exists yet, the records are created on first use instead (see modules/*/system.js).
export const description = "System records: Walking Customer and Unknown Supplier";

const normalize = (s) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

export async function up(db) {
    const owner = await db.collection("users").findOne({ role: { $in: ["super_admin", "admin"] } }, { sort: { createdAt: 1 }, projection: { _id: 1 } });
    if (!owner) return { created: 0, note: "no administrator yet — created on first use" };
    const now = new Date();
    let created = 0;
    const ensure = async (collection, systemKey, doc) => {
        const r = await db.collection(collection).updateOne(
            { systemKey },
            { $setOnInsert: { systemKey, ...doc, phone: "", phoneDigits: "", address: "", isArchived: false, balance: 0, totalPurchases: 0, totalPaid: 0, createdBy: owner._id, createdByName: "System", createdAt: now, updatedAt: now } },
            { upsert: true }
        );
        created += r.upsertedCount;
    };
    await ensure("customers", "walking-customer", { name: "Walking Customer", normalizedName: normalize("Walking Customer"), notes: "System customer for walk-in sales. Always pays in full.", creditAllowed: false, accountStatus: "active", salesCount: 0 });
    await ensure("suppliers", "unknown-supplier", { name: "Unknown Supplier", normalizedName: normalize("Unknown Supplier"), notes: "System supplier for goods whose supplier isn't known." });
    return { created };
}
