// Products: Archive becomes Delete → Recycle Bin. Employees who could archive can now delete (move to
// the bin); products already archived are simply in the Recycle Bin, with the deleter's name and the
// stock they had filled in so the bin can show them.
export const description = "Product archive → Recycle Bin (products:archive → products:delete)";

export async function up(db) {
    const users = db.collection("users");
    const holders = await users.find({ permissions: "products:archive" }).project({ _id: 1 }).toArray();
    for (const u of holders) {
        await users.updateOne({ _id: u._id }, { $addToSet: { permissions: "products:delete" } });
        await users.updateOne({ _id: u._id }, { $pull: { permissions: "products:archive" } });
    }
    let binned = 0;
    for await (const p of db.collection("products").find({ isArchived: true, deletedStock: { $exists: false } })) {
        const who = p.archivedBy ? await users.findOne({ _id: p.archivedBy }, { projection: { firstName: 1, lastName: 1, email: 1 } }) : null;
        const name = who ? `${who.firstName ?? ""} ${who.lastName ?? ""}`.trim() || who.email || null : null;
        const rows = await db.collection("inventory_balances").find({ product: p._id }).toArray();
        const deletedStock = { quantity: rows.reduce((s, r) => s + (r.quantity ?? 0), 0), value: rows.reduce((s, r) => s + (r.value ?? 0), 0) };
        await db.collection("products").updateOne({ _id: p._id }, { $set: { archivedByName: name, deletedStock } });
        binned++;
    }
    return { employees: holders.length, productsInBin: binned };
}
