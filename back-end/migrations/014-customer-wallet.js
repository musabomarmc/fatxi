// Customer wallet. Before the wallet, money the store owed a customer was a negative `balance`
// (store credit) mixed into their debt. Now debt and wallet are separate: every customer with a
// negative balance gets that amount as their wallet, their debt balance goes to 0, and both moves
// are recorded — a TO_WALLET ledger entry (so the debt ledger still adds up) and a CARRIED_OVER
// wallet transaction (so the wallet history starts with where the money came from).
// Safe to run again: only customers whose balance is still negative are touched.
export const description = "Customer wallet: store credit (negative balance) moved into the wallet";

export async function up(db) {
    const customers = db.collection("customers");
    const owner = await db.collection("users").findOne({ role: { $in: ["super_admin", "admin"] } }, { sort: { createdAt: 1 }, projection: { _id: 1, firstName: 1, lastName: 1 } });
    await customers.updateMany({ wallet: { $exists: false } }, { $set: { wallet: 0 } });
    let moved = 0;
    for await (const c of customers.find({ balance: { $lt: 0 } })) {
        const amount = -c.balance;
        const now = new Date();
        await customers.updateOne({ _id: c._id, balance: c.balance }, { $set: { balance: 0 }, $inc: { wallet: amount } });
        const after = await customers.findOne({ _id: c._id }, { projection: { wallet: 1 } });
        const actor = owner?._id ?? c.createdBy;
        await db.collection("customer_ledger").insertOne({ customer: c._id, type: "TO_WALLET", amount, balanceAfter: 0, sale: null, payment: null, reference: "", description: "Store credit moved into the customer's wallet", actor, actorName: "System", createdAt: now });
        await db.collection("customer_wallet").insertOne({ customer: c._id, customerName: c.name, type: "CARRIED_OVER", amount, balanceAfter: after.wallet, sale: null, invoiceNumber: "", payment: null, receiptNumber: "", returnNumber: "", method: null, cashOut: 0, reference: "", reason: "Store credit from before the wallet", actor, actorName: "System", idempotencyKey: null, createdAt: now });
        moved++;
    }
    return { customers: moved };
}
