/**
 * Create the Fatxi Store super administrator (trusted server-side setup — there is no web endpoint).
 *
 *   npm run create-super-admin -- owner@example.com "Full Name"            # asks for the password (hidden)
 *   npm run create-super-admin -- owner@example.com "Full Name" 'Passw0rd!' # password as an argument
 *
 * Run it from the project root. It uses MONGODB_URI from .env. The password is never printed.
 */
import readline from "node:readline";
import mongoose from "mongoose";
import { env } from "../config/env.js";
import "../core/defaults.js";
import { SuperAdminError, USAGE, createSuperAdmin, parseArgs, validateInput } from "../services/superAdmin.service.js";

const fail = (message, code = 1) => {
    console.error(`\n✖ ${message}\n`);
    process.exit(code);
};

/** Ask for the password without echoing it. */
function askHidden(question) {
    return new Promise((resolve) => {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
        rl.stdoutMuted = false;
        rl._writeToOutput = function (s) {
            if (rl.stdoutMuted && !s.includes(question)) rl.output.write(s.includes("\n") ? "\n" : "");
            else rl.output.write(s);
        };
        rl.question(question, (answer) => {
            rl.close();
            process.stdout.write("\n");
            resolve(answer);
        });
        rl.stdoutMuted = true;
    });
}

let args;
try {
    args = parseArgs(process.argv.slice(2));
} catch (err) {
    fail(err.message);
}

if (!args.password) {
    if (!process.stdin.isTTY) fail(`No password given and no terminal to ask for one.\n\n${USAGE}`);
    args.password = await askHidden("Password for the super admin (hidden): ");
    const again = await askHidden("Repeat the password: ");
    if (again !== args.password) fail("The passwords don't match. No changes were made.");
}

// Validate before touching the database, so mistakes are reported instantly.
try {
    validateInput(args);
} catch (err) {
    fail(err.message);
}

if (!env.mongoUri) fail("MONGODB_URI is not set in .env — there is no database to create the account in.");

try {
    await mongoose.connect(env.mongoUri, { serverSelectionTimeoutMS: 10_000 });
} catch (err) {
    fail(`Couldn't connect to MongoDB (${err.name}: ${err.message.split("\n")[0]}).\nCheck that MongoDB is running and that MONGODB_URI in .env is correct. No changes were made.`, 2);
}

try {
    const { user, existingSuperAdmins } = await createSuperAdmin(args, { allowAdditional: args.allowAdditional });
    console.log(`\n✔ Super admin created`);
    console.log(`  Name:  ${user.firstName} ${user.lastName}`);
    console.log(`  Email: ${user.email} (verified)`);
    console.log(`  Role:  super_admin`);
    if (existingSuperAdmins) console.log(`  Note:  there are now ${existingSuperAdmins + 1} super admins.`);
    console.log(`\nSign in at ${env.appUrl}/sign-in — then turn on two-step verification in Settings → Security.\n`);
} catch (err) {
    await mongoose.disconnect().catch(() => {});
    if (err instanceof SuperAdminError) fail(err.message);
    fail(`Unexpected error: ${err.message}. No account was created.`, 2);
}
await mongoose.disconnect();
process.exit(0);
