export const description = "Remove the jobTitle profile field (not part of the generic user model)";

export async function up(db) {
    const r = await db.collection("users").updateMany({ jobTitle: { $exists: true } }, { $unset: { jobTitle: "" } });
    return { updated: r.modifiedCount };
}
