// Product categories: Archive becomes Delete → Recycle Bin. Categories already archived are simply in the
// Recycle Bin; they get a deletion date (their last change) so the bin can show when.
export const description = "Archived product categories → Recycle Bin";

export async function up(db) {
    const r = await db.collection("product_categories").updateMany({ isArchived: true, archivedAt: null }, [{ $set: { archivedAt: { $ifNull: ["$updatedAt", "$$NOW"] }, archivedBy: null, archivedByName: null } }]);
    return { categoriesInBin: r.modifiedCount };
}
