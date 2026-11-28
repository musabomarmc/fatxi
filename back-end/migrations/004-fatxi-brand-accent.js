// Fatxi Store branding: accounts still on the old default accent ("indigo") move to the brand accent.
// Anyone who picks another accent afterwards keeps their choice.
export const description = "Switch accounts on the old default accent to the Fatxi brand accent";

export async function up(db) {
    const r = await db.collection("users").updateMany({ "preferences.accent": "indigo" }, { $set: { "preferences.accent": "fatxi" } });
    return { updated: r.modifiedCount };
}
