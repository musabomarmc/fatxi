import { priceFromMinor } from "../../products/lib/money.js";

/** Serializers. Money leaves the server in major units (e.g. 12.50); stored as minor-unit integers. */

const id = (v) => (v ? String(v._id ?? v) : null);
const m = (v) => priceFromMinor(v ?? 0);

/** Debt/credit split of a balance (positive = owes, negative = store credit). */
export const splitBalance = (balance) => ({ debt: m(Math.max(balance, 0)), storeCredit: m(Math.max(-balance, 0)) });

/** `withMoney` only for people allowed to see customer debts (customers:debts). */
export function toCustomer(c, { withMoney = false } = {}) {
    const out = {
        id: id(c._id),
        name: c.name,
        phone: c.phone ?? "",
        address: c.address ?? "",
        notes: c.notes ?? "",
        isArchived: Boolean(c.isArchived),
        createdBy: { id: id(c.createdBy), name: c.createdByName },
        createdAt: c.createdAt,
        lastPurchaseAt: c.lastPurchaseAt ?? null,
        login: { enabled: Boolean(c.loginEnabled), email: c.email ?? "" },
        accountStatus: c.accountStatus ?? "active",
        statusReason: c.statusReason ?? "",
        allowPendingPurchases: Boolean(c.allowPendingPurchases),
        creditAllowed: c.creditAllowed !== false,
        blockWhenOverdue: Boolean(c.blockWhenOverdue),
        discountPercent: c.systemKey ? 0 : Number(c.discountPercent) || 0,
        isSystem: Boolean(c.systemKey),
        systemKey: c.systemKey ?? null,
    };
    if (withMoney) {
        const { debt } = splitBalance(c.balance ?? 0);
        Object.assign(out, {
            balance: m(c.balance),
            debt,
            wallet: m(c.wallet ?? 0),
            storeCredit: m(c.wallet ?? 0), // older screens: the wallet is the store credit
            totalPurchases: m(c.totalPurchases),
            totalPaid: m(c.totalPaid),
            salesCount: c.salesCount ?? 0,
            lastPaymentAt: c.lastPaymentAt ?? null,
            debtLimit: c.debtLimit === null || c.debtLimit === undefined ? null : m(c.debtLimit),
            status: (c.balance ?? 0) > 0 ? "debt" : (c.wallet ?? 0) > 0 ? "credit" : (c.salesCount ?? 0) > 0 ? "paid" : "none",
        });
    }
    return out;
}

/**
 * Has the customer actually taken the products? Independent of payment: an invoice can be fully paid
 * while goods still wait at the shop, or taken on credit. Counts the lines still on the invoice (not removed,
 * not fully returned). "notReady" = the invoice isn't completed yet (or was cancelled).
 *   collected · partial · waiting · none (nothing left to collect)
 */
export function collectionOf(s) {
    const completed = (Boolean(s.completedAt) || (s.stage ?? "completed") === "completed") && s.stage !== "cancelled" && s.stage !== "pending";
    const lines = (s.items ?? []).filter((i) => !i.removed && i.quantity > 0 && i.quantity - (i.returnedQuantity ?? 0) > 0);
    const taken = lines.filter((i) => i.taken === true);
    const lastTaken = taken.reduce((a, i) => (i.takenAt && (!a || i.takenAt > a) ? i.takenAt : a), null);
    const status = !completed ? "notReady" : !lines.length ? "none" : taken.length === lines.length ? "collected" : taken.length ? "partial" : "waiting";
    return { status, taken: taken.length, total: lines.length, lastTakenAt: lastTaken };
}

export const toSale = (s) => ({
    collection: collectionOf(s),
    id: id(s._id),
    invoiceNumber: s.invoiceNumber,
    customer: s.customer ? { id: id(s.customer), name: s.customerName, phone: s.customerPhone ?? "" } : null,
    // A Walking Customer sale shows the name/phone typed at the till (the account stays Walking Customer).
    contact: s.contactName || s.contactPhone ? { name: s.contactName ?? "", phone: s.contactPhone ?? "" } : null,
    customerName: s.contactName || s.customerName,
    walkIn: !s.customer || s.walkIn === true,
    channel: s.channel,
    items: (s.items ?? []).map((i) => ({
        product: id(i.product),
        productName: i.productName,
        levelId: id(i.levelId),
        levelName: i.levelName,
        conversionToBaseUnit: i.conversionToBaseUnit,
        quantity: i.quantity,
        quantityBase: i.quantityBase,
        unitPrice: m(i.unitPrice),
        discount: m(i.discount),
        lineTotal: m(i.lineTotal),
        returnedQuantity: i.returnedQuantity ?? 0,
        removed: Boolean(i.removed),
        taken: i.taken === true, // false = unknown (not ticked)
        takenAt: i.takenAt ?? null,
        takenBy: i.takenByName ?? null,
    })),
    stage: s.stage ?? "completed",
    completed: Boolean(s.completedAt) || (s.stage ?? "completed") === "completed",
    completedAt: s.completedAt ?? null,
    pendingAmount: m(s.pendingAmount),
    changes: (s.changes ?? []).map((c) => ({ at: c.at, by: c.byName, kind: c.kind, oldTotal: m(c.oldTotal), newTotal: m(c.newTotal), summary: c.summary ?? [], note: c.note ?? "" })),
    returnedAmount: m(s.returnedAmount),
    netTotal: m((s.total ?? 0) - (s.returnedAmount ?? 0)),
    subtotal: m(s.subtotal),
    discount: m(s.discount),
    total: m(s.total),
    paidAtSale: m(s.paidAtSale),
    creditApplied: m(s.creditApplied),
    amountPaid: m(s.amountPaid),
    balanceDue: m(s.balanceDue),
    status: s.status,
    dueDate: s.dueDate ?? null,
    overdue: Boolean(s.balanceDue > 0 && s.dueDate && s.dueDate < new Date()),
    notes: s.notes ?? "",
    soldBy: { id: id(s.soldBy), name: s.soldByName },
    createdAt: s.createdAt,
});

export const toPayment = (p) => ({
    id: id(p._id),
    receiptNumber: p.receiptNumber,
    customer: p.customer ? { id: id(p.customer), name: p.customerName } : null,
    customerName: p.customerName,
    source: p.source,
    amount: m(p.amount),
    method: p.method,
    paidAt: p.paidAt,
    reference: p.reference ?? "",
    notes: p.notes ?? "",
    allocations: (p.allocations ?? []).map((a) => ({ sale: id(a.sale), invoiceNumber: a.invoiceNumber, amount: m(a.amount) })),
    creditAdded: m(p.creditAdded),
    // Remaining debt right after this payment (money beyond the debt went into the wallet: creditAdded).
    balanceAfter: p.balanceAfter === null || p.balanceAfter === undefined ? null : m(p.balanceAfter),
    nextPaymentDate: p.nextPaymentDate ?? null,
    nextPaymentAmount: p.nextPaymentAmount === null || p.nextPaymentAmount === undefined ? null : m(p.nextPaymentAmount),
    receivedBy: { id: id(p.receivedBy), name: p.receivedByName },
    reversed: Boolean(p.reversedAt),
    reversedAt: p.reversedAt ?? null,
    reversedBy: p.reversedBy ? { id: id(p.reversedBy), name: p.reversedByName } : null,
    reversalReason: p.reversalReason ?? null,
    createdAt: p.createdAt,
});

export const toLedger = (e) => ({
    id: id(e._id),
    type: e.type,
    amount: m(e.amount),
    balanceAfter: m(e.balanceAfter),
    sale: id(e.sale),
    payment: id(e.payment),
    reference: e.reference,
    description: e.description,
    actor: { id: id(e.actor), name: e.actorName },
    createdAt: e.createdAt,
});
