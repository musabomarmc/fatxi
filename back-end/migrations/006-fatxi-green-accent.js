// The Fatxi logo moved to green: the short-lived "navy" accent preset was replaced by "lime".
// Accounts that picked "navy" move to the brand accent ("fatxi", now green) so their saved value stays valid.
export const description = 'Replace the retired "navy" accent with the Fatxi brand accent';

export async function up(db) {
    const r = await db.collection("users").updateMany({ "preferences.accent": "navy" }, { $set: { "preferences.accent": "fatxi" } });
    return { updated: r.modifiedCount };
}
