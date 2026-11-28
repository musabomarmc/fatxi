// Cost prices are now entered only for the BIGGEST packaging; smaller levels are calculated from it.
// Level costs move from the currency's minor unit (cents) to cost units (1/10,000), and every product's
// smaller levels are recalculated from its biggest level (or, if that had no cost, scaled up from the
// biggest level that had one). Selling prices are not touched.
export const description = "Level cost prices: entered for the biggest packaging, derived for smaller levels";

export async function up(db) {
    const decimals = Number(process.env.PRODUCTS_CURRENCY_DECIMALS ?? 2);
    const factor = 10 ** (4 - (Number.isInteger(decimals) ? decimals : 2)); // minor units → cost units
    const products = db.collection("products");
    let changed = 0;
    for await (const p of products.find({ "levels.0": { $exists: true } }, { projection: { levels: 1 } })) {
        const levels = [...p.levels].sort((a, b) => a.levelOrder - b.levelOrder).map((l) => ({ ...l, costPrice: (l.costPrice ?? 0) * factor }));
        const top = levels[levels.length - 1];
        let topCost = top.costPrice > 0 ? top.costPrice : 0;
        if (!topCost) {
            for (let i = levels.length - 2; i >= 0; i--) {
                if (levels[i].costPrice > 0) {
                    topCost = Math.round((levels[i].costPrice * top.conversionToBaseUnit) / levels[i].conversionToBaseUnit);
                    break;
                }
            }
        }
        const byId = new Map(levels.map((l) => [String(l._id), topCost > 0 ? (topCost * l.conversionToBaseUnit) / top.conversionToBaseUnit : 0]));
        const next = p.levels.map((l) => ({ ...l, costPrice: byId.get(String(l._id)) ?? 0 }));
        await products.updateOne({ _id: p._id }, { $set: { levels: next } });
        changed++;
    }
    return { products: changed };
}
