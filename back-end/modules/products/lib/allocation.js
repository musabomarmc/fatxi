// @ts-check
/**
 * FEFO (First Expired, First Out) batch allocation — pure, no database access.
 *
 * Normal removals never draw from expired batches (expired stock must be written off on purpose,
 * with the EXPIRED reason, which draws ONLY from expired batches). Among eligible batches the one
 * expiring soonest goes first; batches without an expiry date go last; ties go to the oldest receipt.
 */

/** @typedef {{ _id: any, remainingQuantity: number, expiresAt?: Date | null, receivedAt: Date }} BatchLike */

/** @param {Date | null | undefined} d @param {Date} now */
export const isExpired = (d, now) => Boolean(d) && /** @type {Date} */ (d).getTime() <= now.getTime();

/** @param {BatchLike} a @param {BatchLike} b */
export function fefoOrder(a, b) {
    const ea = a.expiresAt ? a.expiresAt.getTime() : Infinity;
    const eb = b.expiresAt ? b.expiresAt.getTime() : Infinity;
    if (ea !== eb) return ea - eb;
    return a.receivedAt.getTime() - b.receivedAt.getTime();
}

/**
 * @template {BatchLike} T
 * @param {T[]} batches
 * @param {number} quantity base units to take
 * @param {{ now?: Date, onlyExpired?: boolean }} [options]
 * @returns {{ allocations: { batch: T, quantity: number }[], shortfall: number, available: number }}
 */
export function allocateFefo(batches, quantity, { now = new Date(), onlyExpired = false } = {}) {
    const eligible = batches
        .filter((b) => b.remainingQuantity > 0 && (onlyExpired ? isExpired(b.expiresAt, now) : !isExpired(b.expiresAt, now)))
        .sort(fefoOrder);
    const available = eligible.reduce((s, b) => s + b.remainingQuantity, 0);
    /** @type {{ batch: T, quantity: number }[]} */
    const allocations = [];
    let left = quantity;
    for (const batch of eligible) {
        if (left <= 0) break;
        const take = Math.min(left, batch.remainingQuantity);
        allocations.push({ batch, quantity: take });
        left -= take;
    }
    return { allocations, shortfall: left, available };
}
