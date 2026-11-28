export const description = "Remove fields that are no longer part of the generic user model";

export async function up(db) {
    const r = await db.collection("users").updateMany(
        {},
        { $unset: { coverStyle: "", avatarUrl: "", "preferences.dashboard": "", "preferences.notifications.categories.activity": "" } }
    );
    return { updated: r.modifiedCount };
}
