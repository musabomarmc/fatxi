import { z } from "zod";
import { SUPER_ADMIN_ROLE } from "../config/permissions.js";
import { fields } from "../middleware/validate.js";
import { AuditLog } from "../models/auditLog.model.js";
import { User } from "../models/user.model.js";
import { hashPassword } from "./password.service.js";

/**
 * Trusted, server-side Super Admin creation — used ONLY by the CLI command
 * (`npm run create-super-admin`). There is deliberately no HTTP endpoint for this: running it
 * requires shell access to the server and its database credentials.
 *
 * The role is fixed here (never taken from input), the password goes through the same rules and
 * bcrypt hashing as every other account, and the email is marked verified because the operator
 * creating the account is the trust anchor.
 */

export const USAGE = `Usage (from the project root):
  npm run create-super-admin -- <email> "<full name>" [password] [--allow-additional]

  If you leave out the password you'll be asked for it with hidden input (recommended: it then
  never appears in your shell history). Use --allow-additional only if a super admin already
  exists and you really want another one.`;

export class SuperAdminError extends Error {
    constructor(message, code) {
        super(message);
        this.code = code;
    }
}

/** Parse argv (after `--`). Returns { email, fullName, password, allowAdditional } or throws SuperAdminError. */
export function parseArgs(argv) {
    const allowAdditional = argv.includes("--allow-additional");
    const unknownFlags = argv.filter((a) => a.startsWith("--") && a !== "--allow-additional");
    if (unknownFlags.length) throw new SuperAdminError(`Unknown option: ${unknownFlags.join(", ")}\n\n${USAGE}`, "BAD_ARGS");
    const positional = argv.filter((a) => !a.startsWith("--"));
    if (positional.length < 2 || positional.length > 3) throw new SuperAdminError(`Expected an email, a full name and (optionally) a password.\n\n${USAGE}`, "BAD_ARGS");
    const [email, fullName, password] = positional;
    return { email, fullName, password, allowAdditional };
}

const input = z.object({
    email: fields.email,
    fullName: z
        .string()
        .trim()
        .min(2, "Enter the full name (first and last name)")
        .max(121)
        .transform((s) => s.replace(/\s+/g, " ")),
    password: fields.password,
});

/** Validate input; throws SuperAdminError listing every problem (never echoing the password). */
export function validateInput(raw) {
    const r = input.safeParse(raw);
    if (!r.success) {
        const problems = r.error.issues.map((i) => `  - ${i.path.join(".") || "input"}: ${i.message}`);
        throw new SuperAdminError(`Invalid input:\n${problems.join("\n")}`, "INVALID_INPUT");
    }
    const parts = r.data.fullName.split(" ");
    const firstName = parts.shift().slice(0, 60);
    const lastName = (parts.join(" ") || firstName).slice(0, 60);
    return { email: r.data.email, firstName, lastName, password: r.data.password };
}

/**
 * Create the super admin. Refuses to touch an existing account (no silent overwrite/duplicate) and,
 * unless `allowAdditional`, refuses when a super admin already exists.
 * @returns {Promise<{ user: any, existingSuperAdmins: number }>}
 */
export async function createSuperAdmin(raw, { allowAdditional = false } = {}) {
    const { email, firstName, lastName, password } = validateInput(raw);

    const existing = await User.findOne({ email }).lean();
    if (existing) {
        const advice =
            existing.role === SUPER_ADMIN_ROLE
                ? "That account is already a super admin — nothing to do. If you've lost its password, use “Forgot password?” on the sign-in page."
                : `That account exists with the role "${existing.role}". To make it super admin instead of creating a new account, run:\n  npm run set-role -- ${email} super_admin\n(the account keeps its own password; if its email isn't verified it must verify before signing in).`;
        throw new SuperAdminError(`An account with ${email} already exists. No changes were made.\n${advice}`, "EMAIL_EXISTS");
    }

    const existingSuperAdmins = await User.countDocuments({ role: SUPER_ADMIN_ROLE });
    if (existingSuperAdmins > 0 && !allowAdditional) {
        throw new SuperAdminError(
            `${existingSuperAdmins} super admin account${existingSuperAdmins === 1 ? "" : "s"} already exist${existingSuperAdmins === 1 ? "s" : ""}. No changes were made.\nIf you really want another one, run the same command with --allow-additional.`,
            "SUPER_ADMIN_EXISTS"
        );
    }

    const now = new Date();
    const user = await User.create({
        firstName,
        lastName,
        email,
        password: await hashPassword(password),
        passwordSet: true,
        passwordChangedAt: now,
        role: SUPER_ADMIN_ROLE, // fixed here — never from input
        permissions: [],
        status: "active",
        emailVerified: true, // trusted administrative setup
        emailVerifiedAt: now,
    });
    await AuditLog.create({ user: user._id, actor: user._id, action: "admin.superadmin.create", success: true, meta: { method: "cli" } });
    return { user, existingSuperAdmins };
}
