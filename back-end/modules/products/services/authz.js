import { can } from "../../../config/permissions.js";
import { logger } from "../../../utils/logger.js";
import { AppError, unauthorized } from "../../../utils/AppError.js";
import { recordActivity } from "./common.js";

/**
 * Centralised authorization for the Products module.
 *
 * Permissions are read from req.user, which middleware/auth.js reloads from the database on every
 * request — so a change the Admin makes applies to the very next request, and suspended accounts
 * are rejected before reaching here. Nothing the client sends is ever trusted for this.
 */

export const missingPermissions = (user, perms) => perms.filter((p) => !can(user, p));

/** Throw 403 (and log the denied attempt) unless the user has ALL the permissions. */
export async function assertCan(req, perms, { action = "access", product = null, notes = "" } = {}) {
    if (!req.user) throw unauthorized();
    const missing = missingPermissions(req.user, perms);
    if (!missing.length) return;
    try {
        await recordActivity(req, { action, status: "denied", product: product?._id ?? null, productName: product?.productName ?? null, notes: notes || `Missing: ${missing.join(", ")}`, newValue: { missing } });
    } catch (err) {
        logger.warn("Failed to record denied activity", { err });
    }
    throw new AppError(403, "FORBIDDEN", "You don't have permission to do that.", { missing });
}

/** Route middleware variant. */
export const allow =
    (...perms) =>
    async (req, res, next) => {
        try {
            await assertCan(req, perms, { action: `${req.method} ${req.baseUrl}${req.route?.path ?? ""}` });
            next();
        } catch (err) {
            next(err);
        }
    };

/**
 * Permissions needed for each stock operation. Every operation needs the general inventory
 * permission AND the packaging-kind permission (whole vs partial), so permission to remove a
 * complete Box never implies permission to remove loose pieces, and vice versa.
 */
export function stockOperationPermissions(type, kind) {
    const general = {
        STOCK_RECEIPT: "inventory:receive",
        STOCK_RETURN: "inventory:receive",
        STOCK_REMOVAL: "inventory:remove",
        STOCK_ADJUSTMENT_IN: "inventory:adjust",
        STOCK_ADJUSTMENT_OUT: "inventory:adjust",
        REVERSAL: "inventory:adjust",
    }[type];
    const verb = {
        STOCK_RECEIPT: "add",
        STOCK_RETURN: "add",
        STOCK_REMOVAL: "remove",
        STOCK_ADJUSTMENT_IN: "modify",
        STOCK_ADJUSTMENT_OUT: "modify",
        REVERSAL: "edit",
    }[type];
    if (type === "PACKAGE_OPEN") return ["products:view", "partial:open"];
    return ["products:view", general, `${kind}:${verb}`];
}

/** What the current user may see — drives serializers so costs never leak. */
export const visibility = (user) => ({
    stock: can(user, "inventory:view-stock"),
    cost: can(user, "inventory:view-cost"),
    levelCost: can(user, "inventory:view-cost") || can(user, "prices:cost"), // the cost price set on each packaging level
    valuation: can(user, "inventory:view-valuation"),
    batches: can(user, "inventory:view-batches"),
    movements: can(user, "inventory:view-movements"),
});
