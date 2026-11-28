// Invoices now have a stage: pending (stock held, not yet paid or registered as debt) → completed.
// Every invoice saved before this change was final the moment it was saved, so it is "completed".
// Their products are marked "unknown" (not ticked as taken).
export const description = "Invoice stages (pending/completed) and per-product 'taken' ticks";

export async function up(db) {
    const sales = db.collection("sales");
    const r = await sales.updateMany({ stage: { $exists: false } }, [
        { $set: { stage: "completed", pendingAmount: 0, pendingCost: 0, completedAt: "$createdAt", rev: 0 } },
    ]);
    return { invoices: r.modifiedCount };
}
