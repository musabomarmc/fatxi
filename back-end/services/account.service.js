import { env } from "../config/env.js";
import { defaultEmployeePermissions } from "../core/registry.js";
import { sendMail } from "../config/mailer.js";
import { assignableRoles, can } from "../config/permissions.js";
import { User } from "../models/user.model.js";
import { AppError, forbidden } from "../utils/AppError.js";
import { randomToken } from "../utils/crypto.js";
import { logger } from "../utils/logger.js";
import { audit } from "./audit.service.js";
import { templates } from "./email.templates.js";
import { hashPassword } from "./password.service.js";
import { TOKEN_TTL, issueAccountToken, secondsSinceIssued } from "./accountToken.service.js";
import { revokeAllSessions } from "./session.service.js";

/**
 * Account lifecycle shared by the auth routes, the admin routes and modules (e.g. staff management):
 * verification emails, staff invitations and status changes.
 */

const RESEND_THROTTLE_SECONDS = 60;
export const INVITABLE_ROLES = ["admin", "employee"];

const fullName = (u) => `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || u.email;
export const verifyLink = (user, token) => `${env.appUrl}/verify-email?u=${user._id}&t=${encodeURIComponent(token)}`;
export const inviteLink = (user, token) => `${env.appUrl}/accept-invite?u=${user._id}&t=${encodeURIComponent(token)}`;

/** Email a fresh verification link (replacing any earlier one). Throttled per account. */
export async function sendVerificationEmail(user, { resend = false, force = false } = {}) {
    if (!force && secondsSinceIssued(user, "emailVerification") < RESEND_THROTTLE_SECONDS) return { sent: false, throttled: true };
    const token = await issueAccountToken(user, "emailVerification");
    await sendMail({ to: user.email, ...templates.verifyEmail(user.firstName, verifyLink(user, token), TOKEN_TTL.emailVerification, { resend }) });
    return { sent: true };
}

/** Email a fresh invitation link (replacing any earlier one). */
export async function sendInvitationEmail(user, inviter) {
    const token = await issueAccountToken(user, "invitation");
    await sendMail({ to: user.email, ...templates.invitation(user.firstName, user.role, fullName(inviter), inviteLink(user, token), TOKEN_TTL.invitation) });
}

/** An invitation that hasn't been accepted yet (no password chosen, email not verified). */
export const invitationPending = (user) => user.passwordSet === false && !user.emailVerified && Boolean(user.invitedBy);

/**
 * Create a staff account (employee or admin) and email an invitation.
 * Authority comes from the AUTHENTICATED actor only: the role must be one they're allowed to assign
 * (an admin can invite employees; a super admin can invite admins and employees). No password is
 * set by anyone but the invitee, and none is ever emailed.
 */
export async function inviteAccount(req, { firstName, lastName, email, role, permissions }) {
    // New employees start with every employee permission unless a set was chosen.
    if (role === "employee" && permissions === undefined) permissions = defaultEmployeePermissions();
    permissions ??= [];
    const actor = req.user;
    if (!can(actor, "users:invite") || !INVITABLE_ROLES.includes(role) || !assignableRoles(actor).includes(role)) {
        await audit(req, "admin.user.invite", { success: false, meta: { role, reason: "not_allowed" } });
        throw forbidden(role === "admin" ? "Only a super administrator can create administrator accounts." : "You can't create accounts with that role.");
    }
    if (await User.exists({ email })) throw new AppError(409, "EMAIL_TAKEN", "An account with this email already exists.", { fields: { email: "This email is already registered" } });
    // Employees start with the standard employee password and can sign in right away;
    // they must choose their own password at the first sign-in. (Administrators still get an invitation email.)
    if (role === "employee") {
        const user = await User.create({
            firstName,
            lastName: lastName ?? "",
            email,
            role,
            permissions: [...new Set(permissions)],
            password: await hashPassword(env.defaultPasswords.employee),
            passwordSet: true,
            mustChangePassword: true,
            emailVerified: true,
            emailVerifiedAt: new Date(),
            invitedBy: actor._id,
        });
        await audit(req, "admin.user.create", { user: user._id, actor: actor._id, meta: { role, startingPassword: true } });
        return user;
    }
    const user = await User.create({
        firstName,
        lastName,
        email,
        role,
        permissions: role === "employee" ? [...new Set(permissions)] : [],
        password: await hashPassword(randomToken(32)), // unusable until the invitee chooses their own
        passwordSet: false,
        emailVerified: false,
        invitedBy: actor._id,
    });
    await audit(req, "admin.user.invite", { user: user._id, actor: actor._id, meta: { role } });
    try {
        await sendInvitationEmail(user, actor);
    } catch (err) {
        logger.error("Invitation email failed", { err });
        throw new AppError(503, "EMAIL_UNAVAILABLE", "The account was created, but the invitation email couldn't be sent. Use “Resend invitation” once email is working.");
    }
    return user;
}

/** Resend whichever email the account still needs (invitation, or verification link). */
export async function resendAccountEmail(req, target) {
    const user = await User.findById(target._id).select("+emailVerification +invitation");
    if (user.emailVerified) throw new AppError(400, "ALREADY_VERIFIED", "This email address is already verified.");
    if (invitationPending(user)) await sendInvitationEmail(user, req.user);
    else await sendVerificationEmail(user, { resend: true, force: true });
    await audit(req, "admin.user.resend", { user: user._id, actor: req.user._id, meta: { kind: invitationPending(user) ? "invitation" : "verification" } });
    return user;
}

/** Suspending/disabling signs the account out everywhere and kills outstanding email tokens. */
export async function applyStatus(user, status) {
    user.status = status;
    if (status !== "active") {
        user.emailVerification = undefined;
        user.invitation = undefined;
    }
    await user.save();
    if (status !== "active") await revokeAllSessions(user._id, status);
}

/**
 * Put an account back on a starting password (e.g. a customer or employee forgot theirs). They must
 * choose their own at the next sign-in; all their devices are signed out and any lock-out is cleared.
 */
export async function resetToStartingPassword(req, userId, password) {
    const user = await User.findById(userId).select("+password");
    if (!user) throw new AppError(404, "NOT_FOUND", "Account not found");
    user.password = await hashPassword(password);
    user.passwordSet = true;
    user.mustChangePassword = true;
    user.passwordChangedAt = new Date();
    await user.save();
    await User.updateOne({ _id: user._id }, { $set: { failedLogins: 0 }, $unset: { lockUntil: 1 } });
    await revokeAllSessions(user._id, "password_reset_default");
    await audit(req, "account.password.reset.default", { user: user._id });
}
