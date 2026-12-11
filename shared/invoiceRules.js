/** Invoice rules shared by the API and the web app. */

/** From this moment only the super admin may change an invoice: one calendar month after it was made. */
export function invoiceLockDate(createdAt) {
    const d = new Date(createdAt);
    d.setMonth(d.getMonth() + 1);
    return d;
}

export const isInvoiceLocked = (createdAt, now = new Date()) => now >= invoiceLockDate(createdAt);
