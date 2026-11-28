// Upgrade path for databases created by the pre-foundation sample app; a no-op on new projects.
export const description = "Map legacy employee/customer roles to the generic user role";

export async function up(db) {
    const r = await db.collection("users").updateMany({ role: { $in: ["employee", "customer"] } }, { $set: { role: "user" } });
    return { updated: r.modifiedCount };
}
