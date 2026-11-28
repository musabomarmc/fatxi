import { translated } from "../i18n/tx.js";
/** Mirrors the server's password rules (back-end/middleware/validate.js) for instant feedback. */
export const PASSWORD_RULES = translated([
    { id: "length", label: "At least 8 characters", test: (v) => v.length >= 8 },
    { id: "case", label: "Upper- and lower-case letters", test: (v) => /[a-z]/.test(v) && /[A-Z]/.test(v) },
    { id: "number", label: "At least one number", test: (v) => /\d/.test(v) },
]);

export const meetsPasswordRules = (v = "") => PASSWORD_RULES.every((r) => r.test(v));

/** 0–4 strength estimate for the meter. The server rules above are what's enforced. */
export function passwordScore(v = "") {
    if (!v) return 0;
    if (/^(.)\1+$/.test(v) || /^(password|12345678|qwerty)/i.test(v)) return 1;
    let score = PASSWORD_RULES.filter((r) => r.test(v)).length;
    if (v.length >= 12 && /[^A-Za-z0-9]/.test(v)) score += 1;
    return Math.min(score, 4);
}

export const SCORE_LABELS = translated(["Too weak", "Weak", "Fair", "Good", "Strong"]);
