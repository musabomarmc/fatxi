/**
 * Change an EXISTING account's role from the command line (needs server + database access; there is
 * deliberately no web endpoint for creating super admins). To create a brand-new super admin use
 * `npm run create-super-admin` instead.
 *
 *   npm run set-role -- existing@example.com super_admin
 *   npm run set-role -- someone@example.com admin
 *
 * The account still has to verify its email before it can sign in.
 */
import { connectDB, disconnectDB } from "../config/db.js";
import { env } from "../config/env.js";
import { ROLES, User } from "../models/user.model.js";
import { revokeAllSessions } from "../services/session.service.js";

const [email, role = "super_admin"] = process.argv.slice(2);
if (!email || !ROLES.includes(role)) {
    console.error(`Usage: npm run set-role -- <email> <${ROLES.join("|")}>`);
    process.exit(1);
}
if (!env.mongoUri) {
    console.error("MONGODB_URI is not set — there is no persistent database to update.");
    process.exit(1);
}

await connectDB();
const user = await User.findOneAndUpdate({ email: email.toLowerCase() }, { $set: { role, ...(role === "employee" ? {} : { permissions: [] }) } }, { returnDocument: "after" });
if (user) {
    await revokeAllSessions(user._id, "role_change");
    console.log(`${user.email} is now ${role}.`);
    if (!user.emailVerified) console.log("Note: this account's email isn't verified yet — it must verify before it can sign in.");
} else {
    console.log(`No user with email ${email}.`);
}
await disconnectDB();
process.exit(user ? 0 : 1);
