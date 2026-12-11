import mongoose from "mongoose";
import { FINANCE_CATEGORY } from "../../../shared/financeCategories.js";

/**
 * Every movement of money, read from the records that moved it. Nothing is copied or stored twice:
 * each line points back to its own document, so the same money can never be counted twice.
 *
 *   payments            receipts from customers (at the sale, later, or an advance into the wallet)
 *   sale_returns        money given back on a return / cancelled invoice ("cash" refund, by any method)
 *   customer_wallet     wallet money given back to a customer (REFUND)
 *   supplier_payments   money paid to suppliers (with a purchase, or later)
 *   purchase_returns    money a supplier gave back on a return
 *   expenses            expenses
 *   partner_payments    partners taking their profit
 *   safekeeping         money left with the business (deposits in; withdrawals / transfers out)
 *   finance_transactions capital, loans, advances, refunds, bank charges, opening balances, transfers
 *
 * A reversed / voided record keeps its original line and gets a second, opposite line at the moment it
 * was reversed, so history never changes and balances on any past date stay what they were.
 *
 * Line (amounts in minor units):
 *   { key, source, id, number, at, group: in|out|transfer|opening, effect: +1|-1, amount, account,
 *     type, class, category, label, party, reference, description, recordedBy, document, reversal }
 * The account changes by effect × amount. Money In shows group "in" lines as effect × amount, Money Out
 * shows group "out" lines as −effect × amount (a reversal is a negative line in the same section).
 */

const col = (name) => mongoose.connection.collection(name);
const s = (v) => (v ? String(v) : null);

/** Lines a source adds; `rev` makes the opposite line of a reversal. */
function pair(line, reversedAt, reversedBy, reason) {
    const out = [line];
    if (reversedAt) out.push({ ...line, key: `${line.key}:rev`, at: reversedAt, effect: -line.effect, reversal: true, recordedBy: reversedBy ?? line.recordedBy, description: reason ? `Reversed: ${reason}` : "Reversed" });
    return out;
}

const RECEIPT_TYPE = { sale: "sale_receipt", payment: "customer_payment", deposit: "customer_deposit" };
const CLASS = {
    sale_receipt: "receipt",
    customer_payment: "receipt",
    customer_deposit: "liability",
    sale_refund: "settlement",
    wallet_refund: "liability",
    purchase_payment: "payable",
    supplier_payment: "payable",
    purchase_refund: "settlement",
    expense: "expense",
    partner_profit: "equity",
    safekeeping_deposit: "liability",
    safekeeping_withdrawal: "liability",
    safekeeping_transfer: "liability",
};

async function receipts() {
    const rows = await col("payments").find({}, { projection: { receiptNumber: 1, customer: 1, customerName: 1, source: 1, amount: 1, method: 1, paidAt: 1, reference: 1, notes: 1, allocations: 1, receivedByName: 1, reversedAt: 1, reversedByName: 1, reversalReason: 1, createdAt: 1 } }).toArray();
    return rows.flatMap((p) => {
        const type = RECEIPT_TYPE[p.source] ?? "customer_payment";
        const invoices = (p.allocations ?? []).map((a) => a.invoiceNumber).filter(Boolean);
        return pair(
            {
                key: `payments:${p._id}`,
                source: "payments",
                id: s(p._id),
                number: p.receiptNumber,
                at: p.paidAt ?? p.createdAt,
                group: "in",
                effect: 1,
                amount: p.amount,
                account: p.method,
                type,
                party: { kind: p.customer ? "customer" : "walk_in", id: s(p.customer), name: p.customerName ?? "" },
                reference: p.reference ?? "",
                description: p.notes || (invoices.length ? `For ${invoices.join(", ")}` : ""),
                recordedBy: p.receivedByName,
                document: { kind: "receipt", id: s(p._id), number: p.receiptNumber },
                related: invoices,
            },
            p.reversedAt,
            p.reversedByName,
            p.reversalReason
        );
    });
}

async function saleRefunds() {
    const rows = await col("sale_returns").find({ refundMethod: "cash", refundAmount: { $gt: 0 } }, { projection: { returnNumber: 1, sale: 1, invoiceNumber: 1, customer: 1, customerName: 1, refundAmount: 1, refundPaymentMethod: 1, reason: 1, createdByName: 1, createdAt: 1, kind: 1 } }).toArray();
    return rows.map((r) => ({
        key: `sale_returns:${r._id}`,
        source: "sale_returns",
        id: s(r._id),
        number: r.returnNumber,
        at: r.createdAt,
        group: "out",
        effect: -1,
        amount: r.refundAmount,
        account: r.refundPaymentMethod ?? "other",
        type: "sale_refund",
        party: { kind: r.customer ? "customer" : "walk_in", id: s(r.customer), name: r.customerName ?? "" },
        reference: r.invoiceNumber,
        description: r.reason ?? "",
        recordedBy: r.createdByName,
        document: { kind: "invoice", id: s(r.sale), number: r.invoiceNumber },
        related: [r.invoiceNumber],
    }));
}

async function walletRefunds() {
    const rows = await col("customer_wallet").find({ type: "REFUND", cashOut: { $gt: 0 } }, { projection: { customer: 1, customerName: 1, cashOut: 1, method: 1, reference: 1, reason: 1, actorName: 1, createdAt: 1 } }).toArray();
    return rows.map((w) => ({
        key: `customer_wallet:${w._id}`,
        source: "customer_wallet",
        id: s(w._id),
        number: `WR-${String(w._id).slice(-6).toUpperCase()}`,
        at: w.createdAt,
        group: "out",
        effect: -1,
        amount: w.cashOut,
        account: w.method ?? "other",
        type: "wallet_refund",
        party: { kind: "customer", id: s(w.customer), name: w.customerName ?? "" },
        reference: w.reference ?? "",
        description: w.reason ?? "",
        recordedBy: w.actorName,
        document: { kind: "customer", id: s(w.customer), number: w.customerName },
        related: [],
    }));
}

async function supplierPayments() {
    const rows = await col("supplier_payments").find({}, { projection: { paymentNumber: 1, supplier: 1, supplierName: 1, source: 1, amount: 1, method: 1, paidAt: 1, reference: 1, notes: 1, allocations: 1, paidByName: 1, reversedAt: 1, reversedByName: 1, reversalReason: 1, createdAt: 1 } }).toArray();
    return rows.flatMap((p) => {
        const purchases = (p.allocations ?? []).map((a) => a.purchaseNumber).filter(Boolean);
        return pair(
            {
                key: `supplier_payments:${p._id}`,
                source: "supplier_payments",
                id: s(p._id),
                number: p.paymentNumber,
                at: p.paidAt ?? p.createdAt,
                group: "out",
                effect: -1,
                amount: p.amount,
                account: p.method,
                type: p.source === "purchase" ? "purchase_payment" : "supplier_payment",
                party: { kind: "supplier", id: s(p.supplier), name: p.supplierName ?? "" },
                reference: p.reference ?? "",
                description: p.notes || (purchases.length ? `For ${purchases.join(", ")}` : ""),
                recordedBy: p.paidByName,
                document: { kind: "supplier_payment", id: s(p._id), number: p.paymentNumber },
                related: purchases,
            },
            p.reversedAt,
            p.reversedByName,
            p.reversalReason
        );
    });
}

async function purchaseRefunds() {
    const rows = await col("purchase_returns").find({ refundMethod: "cash", refundAmount: { $gt: 0 } }, { projection: { returnNumber: 1, purchase: 1, purchaseNumber: 1, supplier: 1, supplierName: 1, refundAmount: 1, reason: 1, createdByName: 1, createdAt: 1 } }).toArray();
    return rows.map((r) => ({
        key: `purchase_returns:${r._id}`,
        source: "purchase_returns",
        id: s(r._id),
        number: r.returnNumber,
        at: r.createdAt,
        group: "in",
        effect: 1,
        amount: r.refundAmount,
        account: "other", // purchase returns don't record how the supplier paid back
        type: "purchase_refund",
        party: { kind: "supplier", id: s(r.supplier), name: r.supplierName ?? "" },
        reference: r.purchaseNumber,
        description: r.reason ?? "",
        recordedBy: r.createdByName,
        document: { kind: "purchase", id: s(r.purchase), number: r.purchaseNumber },
        related: [r.purchaseNumber],
    }));
}

async function expenses() {
    const rows = await col("expenses").find({}, { projection: { expenseNumber: 1, categoryName: 1, amount: 1, method: 1, spentAt: 1, description: 1, payee: 1, reference: 1, createdByName: 1, voidedAt: 1, voidedByName: 1, voidReason: 1, createdAt: 1 } }).toArray();
    return rows.flatMap((e) =>
        pair(
            {
                key: `expenses:${e._id}`,
                source: "expenses",
                id: s(e._id),
                number: e.expenseNumber,
                at: e.spentAt ?? e.createdAt,
                group: "out",
                effect: -1,
                amount: e.amount,
                account: e.method,
                type: "expense",
                category: e.categoryName,
                party: { kind: "payee", id: null, name: e.payee ?? "" },
                reference: e.reference ?? "",
                description: e.description ?? "",
                recordedBy: e.createdByName,
                document: { kind: "expense", id: s(e._id), number: e.expenseNumber },
                related: [],
            },
            e.voidedAt,
            e.voidedByName,
            e.voidReason
        )
    );
}

async function partnerPayments() {
    const rows = await col("partner_payments").find({}, { projection: { number: 1, period: 1, partner: 1, partnerName: 1, amount: 1, method: 1, paidAt: 1, reference: 1, note: 1, createdByName: 1, voidedAt: 1, voidedByName: 1, voidReason: 1, createdAt: 1 } }).toArray();
    return rows.flatMap((p) =>
        pair(
            {
                key: `partner_payments:${p._id}`,
                source: "partner_payments",
                id: s(p._id),
                number: p.number,
                at: p.paidAt ?? p.createdAt,
                group: "out",
                effect: -1,
                amount: p.amount,
                account: p.method,
                type: "partner_profit",
                category: p.period,
                party: { kind: "partner", id: s(p.partner), name: p.partnerName ?? "" },
                reference: p.reference ?? "",
                description: p.note || `Profit for ${p.period}`,
                recordedBy: p.createdByName,
                document: { kind: "partner_payment", id: s(p._id), number: p.number },
                related: [p.period],
            },
            p.voidedAt,
            p.voidedByName,
            p.voidReason
        )
    );
}

const SK_TYPE = { DEPOSIT: ["safekeeping_deposit", 1], WITHDRAWAL: ["safekeeping_withdrawal", -1], TRANSFER: ["safekeeping_transfer", -1] };

async function safekeeping() {
    const rows = await col("safekeeping_transactions")
        .find({ status: { $in: ["completed", "reversed"] }, type: { $in: ["DEPOSIT", "WITHDRAWAL", "TRANSFER", "REVERSAL"] } }, { projection: { reference: 1, owner: 1, ownerName: 1, type: 1, amount: 1, method: 1, completedAt: 1, completedByName: 1, reason: 1, externalReference: 1, reversalOf: 1, depositorName: 1, recipient: 1, createdAt: 1 } })
        .toArray();
    const byId = new Map(rows.map((t) => [String(t._id), t]));
    const out = [];
    for (const t of rows) {
        const original = t.type === "REVERSAL" ? byId.get(String(t.reversalOf)) : t;
        const kind = original && SK_TYPE[original.type];
        if (!kind) continue; // business use / repayments and adjustments don't move money between accounts
        const [type, effect] = kind;
        out.push({
            key: `safekeeping:${t._id}`,
            source: "safekeeping",
            id: s(t._id),
            number: t.reference,
            at: t.completedAt ?? t.createdAt,
            group: effect > 0 ? "in" : "out",
            effect: t.type === "REVERSAL" ? -effect : effect,
            amount: t.amount,
            account: t.method ?? original.method ?? "other",
            type,
            party: { kind: "safekeeping", id: s(t.owner), name: t.ownerName ?? "" },
            reference: t.externalReference ?? "",
            description: t.type === "REVERSAL" ? `Reversed ${original.reference}${t.reason ? `: ${t.reason}` : ""}` : t.reason || t.depositorName || t.recipient?.name || "",
            recordedBy: t.completedByName ?? "",
            document: { kind: "safekeeping_owner", id: s(t.owner), number: t.reference },
            related: t.type === "REVERSAL" ? [original.reference] : [],
            reversal: t.type === "REVERSAL",
        });
    }
    return out;
}

async function otherTransactions() {
    const rows = await col("finance_transactions").find({}).toArray();
    return rows.flatMap((t) => {
        const cat = FINANCE_CATEGORY[t.category];
        const base = {
            source: "finance",
            id: s(t._id),
            number: t.number,
            at: t.occurredAt,
            amount: t.amount,
            type: t.category,
            party: { kind: t.party?.kind ?? null, id: s(t.party?.id), name: t.party?.name ?? "" },
            reference: t.reference ?? "",
            description: t.description || t.reason || "",
            recordedBy: t.createdByName,
            document: { kind: "finance", id: s(t._id), number: t.number },
            related: t.relatedDocument ? [t.relatedDocument] : [],
        };
        if (t.direction === "transfer") {
            return [
                ...pair({ ...base, key: `finance:${t._id}:from`, group: "transfer", effect: -1, account: t.account, counterAccount: t.toAccount }, t.voidedAt, t.voidedByName, t.voidReason),
                ...pair({ ...base, key: `finance:${t._id}:to`, group: "transfer", effect: 1, account: t.toAccount, counterAccount: t.account }, t.voidedAt, t.voidedByName, t.voidReason),
            ];
        }
        const group = cat?.class === "opening" ? "opening" : t.direction;
        return pair({ ...base, key: `finance:${t._id}`, group, effect: t.direction === "in" ? 1 : -1, account: t.account }, t.voidedAt, t.voidedByName, t.voidReason);
    });
}

/** Every line, oldest first (ties: original before its reversal, then by key so the order never changes). */
export async function allMovements() {
    const parts = await Promise.all([receipts(), saleRefunds(), walletRefunds(), supplierPayments(), purchaseRefunds(), expenses(), partnerPayments(), safekeeping(), otherTransactions()]);
    const lines = parts.flat().map((l) => ({ reversal: false, category: null, counterAccount: null, ...l, class: FINANCE_CATEGORY[l.type]?.class ?? CLASS[l.type] ?? "other", at: new Date(l.at) }));
    lines.sort((a, b) => a.at - b.at || Number(a.reversal) - Number(b.reversal) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    return lines;
}

/** What a line adds to Money In / Money Out (signed: a reversal is negative). */
export const inValue = (l) => (l.group === "in" ? l.effect * l.amount : 0);
export const outValue = (l) => (l.group === "out" ? -l.effect * l.amount : 0);
