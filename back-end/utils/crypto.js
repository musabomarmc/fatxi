import crypto from "node:crypto";
import { env } from "../config/env.js";

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");
export const sha256 = (value) => crypto.createHash("sha256").update(String(value)).digest("hex");

/** Constant-time string comparison. */
export function safeEqual(a, b) {
    const ab = Buffer.from(String(a));
    const bb = Buffer.from(String(b));
    return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/** Numeric one-time code, generated with a CSPRNG (Math.random is not suitable for secrets). */
export const numericCode = (digits = 6) => crypto.randomInt(0, 10 ** digits).toString().padStart(digits, "0");

/** Hash for short-lived codes; keyed so a database leak alone can't brute-force them offline. */
export const hashCode = (code) => crypto.createHmac("sha256", env.jwtSecret).update(String(code)).digest("hex");

const encKey = crypto.createHash("sha256").update(env.encryptionKey).digest();

/** AES-256-GCM encryption for secrets that must be recoverable (e.g. TOTP seeds). */
export function encrypt(plain) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", encKey, iv);
    const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64url")).join(".");
}

export function decrypt(payload) {
    const [iv, tag, data] = payload.split(".").map((p) => Buffer.from(p, "base64url"));
    const decipher = crypto.createDecipheriv("aes-256-gcm", encKey, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}
