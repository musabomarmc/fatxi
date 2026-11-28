// Cost prices follow the moving weighted average: for every product that has stock, each level's cost
// becomes (stock value ÷ quantity) × the level's units, unrounded. Products without stock keep their
// starting cost. Selling prices are not touched.
export const description = "Level cost prices from the moving weighted average of current stock";

export async function up(db) {
    let changed = 0;
    for await (const b of db.collection("inventory_balances").find({ quantity: { $gt: 0 }, value: { $gt: 0 } })) {
        const p = await db.collection("products").findOne({ _id: b.product }, { projection: { levels: 1 } });
        if (!p?.levels?.length) continue;
        const perBase = b.value / b.quantity;
        await db.collection("products").updateOne({ _id: p._id }, { $set: { levels: p.levels.map((l) => ({ ...l, costPrice: perBase * l.conversionToBaseUnit })) } });
        changed++;
    }
    return { products: changed };
}
