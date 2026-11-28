// Fatxi Store sells at one price per packaging level: the retail price and retail channel are gone.
//   - anyone who could sell (sales:retail or sales:wholesale) now has "Make sales" (sales:sell)
//   - the "Edit retail prices" permission is removed (selling prices stay under prices:wholesale)
//   - the old retail prices are removed from products
export const description = "Single selling price: drop retail prices and the retail sales channel";

export async function up(db) {
    const users = db.collection("users");
    const sellers = await users.updateMany({ permissions: { $in: ["sales:retail", "sales:wholesale"] } }, { $addToSet: { permissions: "sales:sell" } });
    await users.updateMany({}, { $pull: { permissions: { $in: ["sales:retail", "sales:wholesale", "prices:retail"] } } });
    const products = await db.collection("products").updateMany({ "levels.retailPrice": { $exists: true } }, { $unset: { "levels.$[].retailPrice": "" } });
    return { sellers: sellers.modifiedCount, products: products.modifiedCount };
}
