// @ts-check
import { hashCode, numericCode, safeEqual } from "../utils/crypto.js";

/**
 * Short-lived numeric codes (password reset, email verification, email change).
 * Only an HMAC of the code is stored; each code has an expiry and an attempt limit.
 * `field` names a sub-document on the user shaped { hash, expiresAt, attempts } (select: false).
 */
export const MAX_CODE_ATTEMPTS = 5;

/**
 * Create a code, store its hash on the user and save. Returns the plain code (send it, never log it).
 * @param {any} user Mongoose user document
 * @param {string} field
 * @param {number} minutes
 * @returns {Promise<string>}
 */
export async function issueCode(user, field, minutes) {
    const code = numericCode(6);
    user[field] = { hash: hashCode(code), expiresAt: new Date(Date.now() + minutes * 60 * 1000), attempts: 0 };
    await user.save();
    return code;
}

/**
 * True if the code matches and is still valid. Failed attempts are counted and persisted.
 * @param {any} user Mongoose user document (with `field` selected)
 * @param {string} field
 * @param {string} code
 * @returns {Promise<boolean>}
 */
export async function checkCode(user, field, code) {
    /** @type {import("../types.js").CodeEntry | undefined} */
    const entry = user[field];
    if (!entry?.hash || !entry.expiresAt || entry.expiresAt < new Date() || entry.attempts >= MAX_CODE_ATTEMPTS) return false;
    if (safeEqual(entry.hash, hashCode(code))) return true;
    entry.attempts += 1;
    user.markModified(field);
    await user.save();
    return false;
}
