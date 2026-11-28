// @ts-check
/**
 * Product-name normalisation and similarity (duplicate prevention).
 *   "  Coca-Cola  330ml " → "coca cola 330ml"      (normalized: exact duplicates are blocked)
 *   compact form          → "cocacola330ml"        (catches spacing/punctuation variants)
 */

/** @param {string} name */
export function normalizeName(name) {
    return String(name ?? "")
        .normalize("NFKD")
        .replace(/[̀-ͯ]/g, "") // strip accents
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim()
        .replace(/\s+/g, " ");
}

/** Display form: trimmed with single spaces (case preserved). @param {string} name */
export const cleanName = (name) => String(name ?? "").trim().replace(/\s+/g, " ");

/** @param {string} normalized */
export const compactName = (normalized) => normalized.replace(/\s+/g, "");

/** @param {string} normalized */
export const nameTokens = (normalized) => [...new Set(normalized.split(" ").filter((t) => t.length >= 2))];

/** Levenshtein distance (two-row dynamic programming). @param {string} a @param {string} b */
export function levenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const cur = [i];
        for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = cur;
    }
    return prev[b.length];
}

/**
 * Similarity in [0, 1] between two normalized names: the best of edit-distance similarity on the
 * compact forms and token-set overlap (word order ignored).
 * @param {string} a @param {string} b
 */
export function similarity(a, b) {
    const ca = compactName(a);
    const cb = compactName(b);
    if (!ca || !cb) return 0;
    const edit = 1 - levenshtein(ca, cb) / Math.max(ca.length, cb.length);
    const ta = new Set(a.split(" "));
    const tb = new Set(b.split(" "));
    const inter = [...ta].filter((t) => tb.has(t)).length;
    const jaccard = inter / new Set([...ta, ...tb]).size;
    return Math.max(edit, jaccard);
}

export const SIMILARITY_THRESHOLD = 0.8;
