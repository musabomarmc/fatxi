import { AppError, badRequest, conflict, notFound } from "../../../utils/AppError.js";
import { audit } from "../../../services/audit.service.js";
import { notify } from "../../../services/notification.service.js";
import { publicFileUrl } from "../../../services/file.service.js";
import { logger } from "../../../utils/logger.js";
import { permissionsFor } from "../../../config/permissions.js";
import { User } from "../../../models/user.model.js";
import { priceFromMinor } from "../../products/lib/money.js";
import { normalizeName } from "../../products/lib/names.js";
import { Category, Product } from "../../products/models/product.model.js";
import { InventoryBalance, InventoryBatch } from "../../products/models/inventory.model.js";
import { displayName, ensureCounter, escapeRegex, inTransaction, nextSequence } from "../../products/services/common.js";
import { Customer, OrderRequest } from "../models.js";
import { purchaseBlocks } from "./rules.service.js";
import { createSale } from "./sales.service.js";

/**
 * The customer shop: a read-only product list for signed-in customers, and order requests they send
 * from their cart. A request is only a request — no stock is held and nothing is owed until staff
 * approve it into a pending invoice.
 */

/** The customer record linked to the signed-in account. */
export async function customerOf(user) {
    const c = await Customer.findOne({ user: user._id, loginEnabled: true }).lean();
    if (!c) throw notFound("No customer account is linked to this sign-in.");
    return c;
}

/* ─── Catalog ──────────────────────────────────────────────────────────────────────────── */

export async function catalog({ search = "", categoryId = "", page = 1, limit = 24 }) {
    const match = { isArchived: false };
    if (categoryId) match.category = categoryId;
    if (search.trim()) {
        const rx = new RegExp(escapeRegex(normalizeName(search.trim())), "i");
        match.$or = [{ normalizedName: rx }, { keywords: { $regex: escapeRegex(search.trim().toLowerCase()) } }];
    }
    const [items, total, categories] = await Promise.all([
        Product.find(match).sort({ productName: 1, _id: 1 }).skip((page - 1) * limit).limit(limit).lean(),
        Product.countDocuments(match),
        Category.find({ isArchived: { $ne: true } }).sort({ name: 1 }).lean(),
    ]);
    const ids = items.map((p) => p._id);
    const [balances, expired] = await Promise.all([
        InventoryBalance.aggregate([{ $match: { product: { $in: ids } } }, { $group: { _id: "$product", quantity: { $sum: "$quantity" } } }]),
        // Expired batches can't be sold, so they don't count as available (near-expiry stock still does).
        InventoryBatch.aggregate([{ $match: { product: { $in: ids }, remainingQuantity: { $gt: 0 }, expiresAt: { $ne: null, $lte: new Date() } } }, { $group: { _id: "$product", quantity: { $sum: "$remainingQuantity" } } }]),
    ]);
    const expiredQty = new Map(expired.map((b) => [String(b._id), b.quantity]));
    const stock = new Map(balances.map((b) => [String(b._id), Math.max(b.quantity - (expiredQty.get(String(b._id)) ?? 0), 0)]));
    const catName = new Map(categories.map((c) => [String(c._id), c.name]));
    return {
        items: items.map((p) => {
            const qty = stock.get(String(p._id)) ?? 0;
            return {
                id: String(p._id),
                productName: p.productName,
                category: p.category ? catName.get(String(p.category)) ?? null : null,
                description: p.description ?? "",
                imageUrl: publicFileUrl(p.publicImage),
                // Customers see availability per packaging, never exact stock or costs.
                levels: [...p.levels]
                    .sort((a, b) => b.levelOrder - a.levelOrder)
                    .map((l) => ({ id: String(l._id), levelName: l.levelName, price: priceFromMinor(l.wholesalePrice ?? 0), contains: l.levelOrder > 0 ? `${l.conversionToBaseUnit} ${p.levels.find((x) => x.levelOrder === 0)?.levelName ?? ""}` : null, available: qty >= l.conversionToBaseUnit })),
                available: qty > 0,
            };
        }),
        categories: categories.map((c) => ({ id: String(c._id), name: c.name })),
        total,
        page,
        pages: Math.max(1, Math.ceil(total / limit)),
    };
}

/* ─── Requests ─────────────────────────────────────────────────────────────────────────── */

export const toOrder = (o) => ({
    id: String(o._id),
    orderNumber: o.orderNumber,
    customer: { id: String(o.customer), name: o.customerName },
    items: o.items.map((i) => ({ product: String(i.product), productName: i.productName, levelId: String(i.levelId), levelName: i.levelName, quantity: i.quantity, unitPrice: priceFromMinor(i.unitPrice), lineTotal: priceFromMinor(i.lineTotal) })),
    total: priceFromMinor(o.total),
    note: o.note ?? "",
    status: o.status,
    sale: o.sale ? String(o.sale) : null,
    invoiceNumber: o.invoiceNumber ?? null,
    decidedBy: o.decidedByName ?? null,
    decidedAt: o.decidedAt ?? null,
    reason: o.reason ?? "",
    createdAt: o.createdAt,
});

/** Staff who handle requests: anyone who can make sales. */
async function sellers() {
    const users = await User.find({ status: "active", role: { $in: ["super_admin", "admin", "employee"] } }).select("role permissions").lean();
    return users.filter((u) => permissionsFor(u).includes("sales:sell")).map((u) => u._id);
}
const tell = (userId, payload) => notify(userId, { category: "orders", ...payload }).catch((err) => logger.warn("Order notification failed", { err }));

/** A customer sends their cart. Prices are taken from the products now (shown to the customer). */
export async function createOrder(req, { items, note = "", idempotencyKey }) {
    const customer = await customerOf(req.user);
    const blocks = purchaseBlocks(customer);
    if (blocks.length) throw new AppError(403, "CUSTOMER_RESTRICTED", "Your account can't place orders right now. Please contact the store.");
    if (idempotencyKey) {
        const prior = await OrderRequest.findOne({ user: req.user._id, idempotencyKey }).lean();
        if (prior) return prior;
    }
    const lines = [];
    const seen = new Set();
    for (const [i, it] of items.entries()) {
        const p = await Product.findOne({ _id: it.productId, isArchived: false }).lean();
        const level = p?.levels.find((l) => String(l._id) === String(it.levelId));
        if (!p || !level) throw badRequest("One of the products is no longer available.", { fields: { [`items.${i}`]: "Not available" } });
        const key = `${p._id}:${level._id}`;
        if (seen.has(key)) throw badRequest("The same product and packaging is in the cart twice.", { fields: { [`items.${i}`]: "Duplicate" } });
        seen.add(key);
        const unitPrice = level.wholesalePrice ?? 0;
        lines.push({ product: p._id, productName: p.productName, levelId: level._id, levelName: level.levelName, quantity: it.quantity, unitPrice, lineTotal: unitPrice * it.quantity });
    }
    await ensureCounter("order");
    const order = await inTransaction(async (session) => {
        const orderNumber = `ORD-${String(await nextSequence("order", session)).padStart(6, "0")}`;
        const [o] = await OrderRequest.create(
            [{ orderNumber, customer: customer._id, customerName: customer.name, user: req.user._id, items: lines, total: lines.reduce((s, l) => s + l.lineTotal, 0), note, idempotencyKey: idempotencyKey ?? null }],
            { session }
        );
        return o.toObject();
    });
    await audit(req, "orders.create", { meta: { order: order.orderNumber, customer: String(customer._id), total: priceFromMinor(order.total) } });
    for (const id of await sellers()) await tell(id, { title: `New order request from ${customer.name}`, body: `${order.orderNumber} · ${order.items.length} products · ${priceFromMinor(order.total)}${note ? ` — ${note}` : ""}`, link: `/orders?open=${order._id}`, level: "info" });
    return order;
}

export async function cancelMyOrder(req, orderId) {
    const customer = await customerOf(req.user);
    const o = await OrderRequest.findOneAndUpdate({ _id: orderId, customer: customer._id, status: "pending" }, { $set: { status: "cancelled", decidedAt: new Date(), decidedByName: displayName(req.user), reason: "Cancelled by the customer" } }, { returnDocument: "after" }).lean();
    if (!o) throw conflict("Only a request that is still waiting can be cancelled.");
    await audit(req, "orders.cancel", { meta: { order: o.orderNumber } });
    return o;
}

/** Staff approve: the request becomes a PENDING invoice (stock held) for this customer. */
export async function approveOrder(req, orderId, { items, note = "" } = {}) {
    const o = await OrderRequest.findById(orderId).lean();
    if (!o) throw notFound("Order request not found");
    if (o.status !== "pending") throw conflict("This request was already handled.");
    const lines = items?.length ? items : o.items.map((i) => ({ productId: String(i.product), levelId: String(i.levelId), quantity: i.quantity }));
    const claimed = await OrderRequest.findOneAndUpdate({ _id: o._id, status: "pending" }, { $set: { status: "approved", decidedBy: req.user._id, decidedByName: displayName(req.user), decidedAt: new Date() } }, { returnDocument: "after" }).lean();
    if (!claimed) throw conflict("This request was already handled.");
    let sale;
    try {
        ({ sale } = await createSale(req, { customerId: String(o.customer), items: lines, complete: false, notes: [`Order request ${o.orderNumber}`, o.note, note].filter(Boolean).join(" — "), idempotencyKey: `order-${o._id}` }));
    } catch (err) {
        // Nothing was created: put the request back so it can be fixed and approved again.
        await OrderRequest.updateOne({ _id: o._id, status: "approved", sale: null }, { $set: { status: "pending", decidedBy: null, decidedByName: null, decidedAt: null } });
        throw err;
    }
    const done = await OrderRequest.findByIdAndUpdate(o._id, { $set: { sale: sale._id, invoiceNumber: sale.invoiceNumber, reason: note } }, { returnDocument: "after" }).lean();
    await audit(req, "orders.approve", { meta: { order: o.orderNumber, invoice: sale.invoiceNumber } });
    await tell(o.user, { title: `Your order ${o.orderNumber} was accepted`, body: `Invoice ${sale.invoiceNumber} is being prepared.${note ? ` ${note}` : ""}`, link: "/my/orders", level: "success" });
    return { order: done, sale };
}

/* ─── Requests nobody answers ──────────────────────────────────────────────────────────── */

export const ORDER_ANSWER_DAYS = 7;
export const UNANSWERED_REASON = "Not answered within 7 days";

/**
 * A request still waiting ${ORDER_ANSWER_DAYS} days after it was sent is rejected automatically: the
 * customer is told, and every admin gets a report so they can follow up.
 */
export async function rejectUnansweredOrders(now = new Date()) {
    const cutoff = new Date(now.getTime() - ORDER_ANSWER_DAYS * 86_400_000);
    const due = await OrderRequest.find({ status: "pending", createdAt: { $lt: cutoff } }).lean();
    if (!due.length) return { rejected: 0 };
    const admins = (await User.find({ status: "active", role: { $in: ["super_admin", "admin"] } }).select("_id").lean()).map((u) => u._id);
    let rejected = 0;
    for (const o of due) {
        // Only if it is still waiting: staff may have answered a moment ago.
        const done = await OrderRequest.findOneAndUpdate({ _id: o._id, status: "pending" }, { $set: { status: "rejected", decidedBy: null, decidedByName: "Automatic", decidedAt: now, reason: UNANSWERED_REASON } }, { returnDocument: "after" }).lean();
        if (!done) continue;
        rejected++;
        await tell(o.user, { title: `Your order ${o.orderNumber} was not accepted`, body: UNANSWERED_REASON, link: "/my/orders", level: "warning" });
        for (const id of admins) await tell(id, { title: `Order request ${o.orderNumber} from ${o.customerName} was rejected automatically`, body: `Nobody approved or rejected it within ${ORDER_ANSWER_DAYS} days.`, link: `/orders?open=${o._id}`, level: "warning" });
    }
    if (rejected) logger.info(`Rejected ${rejected} order request(s) nobody answered within ${ORDER_ANSWER_DAYS} days`);
    return { rejected };
}

/** Check hourly while the server runs. */
export function startOrderExpiryScheduler() {
    const tick = () => rejectUnansweredOrders().catch((err) => logger.error("Rejecting unanswered order requests failed", { err }));
    setTimeout(tick, 30_000).unref();
    setInterval(tick, 3_600_000).unref();
}

export async function rejectOrder(req, orderId, { reason }) {
    const o = await OrderRequest.findOneAndUpdate({ _id: orderId, status: "pending" }, { $set: { status: "rejected", decidedBy: req.user._id, decidedByName: displayName(req.user), decidedAt: new Date(), reason } }, { returnDocument: "after" }).lean();
    if (!o) throw conflict("This request was already handled.");
    await audit(req, "orders.reject", { meta: { order: o.orderNumber, reason } });
    await tell(o.user, { title: `Your order ${o.orderNumber} was not accepted`, body: reason, link: "/my/orders", level: "warning" });
    return o;
}
