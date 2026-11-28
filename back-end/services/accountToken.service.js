// @ts-check
import { hashCode, randomToken, safeEqual } from "../utils/crypto.js";

/**
 * Single-use link tokens for email verification and staff invitations.
 *
 *  - 32 random bytes from a CSPRNG (base64url), sent only in the email link.
 *  - Only a keyed HMAC is stored (user.<field>, select: false) — a database leak can't be replayed.
 *  - Expire, are limited in attempts, and are deleted the moment they're used or replaced, so a
 *    token can never be used twice and issuing a new one invalidates the old one.
 *  - Links carry the account id too, so a token is only ever checked against the account it was
 *    issued for.
 */
export const TOKEN_TTL = {
    emailVerification: 24 * 60, // minutes
    invitation: 7 * 24 * 60,
};
const MAX_ATTEMPTS = 5;

/**
 * Issue a token, store its hash on the user and save. Returns the plain token — put it in the email
 * link only; never log it.
 * @param {any} user Mongoose user document
 * @param {"emailVerification" | "invitation"} field
 */
export async function issueAccountToken(user, field) {
    const token = randomToken(32);
    user[field] = { hash: hashCode(token), expiresAt: new Date(Date.now() + TOKEN_TTL[field] * 60_000), attempts: 0 };
    await user.save();
    return token;
}

/**
 * True when `token` is the live token for this user. Wrong guesses are counted (and persisted);
 * after MAX_ATTEMPTS the token is dead and a new one must be requested.
 * @param {any} user Mongoose user document with `field` selected
 * @param {"emailVerification" | "invitation"} field
 * @param {string} token
 */
export async function checkAccountToken(user, field, token) {
    const entry = user[field];
    if (!entry?.hash || !entry.expiresAt || entry.expiresAt < new Date() || entry.attempts >= MAX_ATTEMPTS) return false;
    if (safeEqual(entry.hash, hashCode(token))) return true;
    entry.attempts += 1;
    user.markModified(field);
    await user.save();
    return false;
}

/**
 * Seconds since the current token for `field` was issued (Infinity if none) — for resend throttling.
 * @param {any} user
 * @param {"emailVerification" | "invitation"} field
 */
export function secondsSinceIssued(user, field) {
    const entry = user[field];
    if (!entry?.expiresAt) return Infinity;
    return (Date.now() - (entry.expiresAt.getTime() - TOKEN_TTL[field] * 60_000)) / 1000;
}
