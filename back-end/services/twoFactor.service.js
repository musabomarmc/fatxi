import * as OTPAuth from "otpauth";
import QRCode from "qrcode";
import { env } from "../config/env.js";
import { decrypt, encrypt, hashCode, randomToken } from "../utils/crypto.js";

const totpFor = (secretBase32, label) =>
    new OTPAuth.TOTP({
        issuer: env.appName,
        label,
        algorithm: "SHA1",
        digits: 6,
        period: 30,
        secret: OTPAuth.Secret.fromBase32(secretBase32),
    });

export async function createSetup(email) {
    const secret = new OTPAuth.Secret({ size: 20 });
    const totp = totpFor(secret.base32, email);
    const otpauthUrl = totp.toString();
    const qrDataUrl = await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 220 });
    return { encryptedSecret: encrypt(secret.base32), secret: secret.base32, otpauthUrl, qrDataUrl };
}

/**
 * Accepts the current code and one step either side (clock drift). Pass the last accepted
 * step to reject replays: a code that was already used — or an older one — is refused.
 * Returns the matched time step (store it as twoFactor.lastStep) or null.
 */
export function verifyTotp(encryptedSecret, code, { label = "user", lastStep = -1 } = {}) {
    if (!encryptedSecret || !/^\d{6}$/.test(String(code))) return null;
    const delta = totpFor(decrypt(encryptedSecret), label).validate({ token: String(code), window: 1 });
    if (delta === null) return null;
    const step = Math.floor(Date.now() / 1000 / 30) + delta;
    return step > lastStep ? step : null;
}

/** Ten single-use recovery codes, e.g. "k3f9-2xq7". Only HMAC hashes are stored. */
export function createRecoveryCodes() {
    const codes = Array.from({ length: 10 }, () => {
        const raw = randomToken(8).replace(/[^a-z0-9]/gi, "").toLowerCase().padEnd(8, "x").slice(0, 8);
        return `${raw.slice(0, 4)}-${raw.slice(4)}`;
    });
    return { codes, hashes: codes.map((c) => hashCode(c)) };
}

/** Returns the remaining hashes if the code matched, otherwise null. */
export function consumeRecoveryCode(hashes = [], code) {
    const h = hashCode(String(code).trim().toLowerCase());
    const idx = hashes.indexOf(h);
    if (idx === -1) return null;
    return hashes.filter((_, i) => i !== idx);
}
