// Customers who can sign in get the default customer-portal permissions (they could already see
// their debt, invoices, payments, statement and agreed dates). The shop and order requests start off.
export const description = "Customer permissions (portal:…) on customer sign-in accounts";

const DEFAULTS = ["portal:balance", "portal:invoices", "portal:payments", "portal:statement", "portal:upcoming"];

export async function up(db) {
    const linked = await db.collection("customers").find({ user: { $ne: null } }).project({ user: 1 }).toArray();
    const ids = linked.map((c) => c.user);
    const r = ids.length ? await db.collection("users").updateMany({ _id: { $in: ids }, role: "customer" }, { $set: { permissions: DEFAULTS } }) : { modifiedCount: 0 };
    return { customers: r.modifiedCount };
}
