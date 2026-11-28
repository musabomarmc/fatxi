// Fatxi Store account roles: the generic "user" role splits into "employee" and "customer".
//   - "user" accounts that hold individually granted permissions were staff → "employee"
//   - every other "user" account → "customer" (least privilege; an administrator can promote it)
// Admins stay admins. Nobody becomes super_admin here — that's only ever done with the CLI.
export const description = 'Split the "user" role into "employee" (accounts with granted permissions) and "customer"';

export async function up(db) {
    const users = db.collection("users");
    const employees = await users.updateMany({ role: "user", "permissions.0": { $exists: true } }, { $set: { role: "employee" } });
    const customers = await users.updateMany({ role: "user" }, { $set: { role: "customer" } });
    return { employees: employees.modifiedCount, customers: customers.modifiedCount };
}
