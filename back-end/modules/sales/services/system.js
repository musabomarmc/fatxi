import { badRequest } from "../../../utils/AppError.js";
import { normalizeName } from "../../products/lib/names.js";
import { Customer } from "../models.js";

/**
 * "Walking Customer": the permanent system customer for people who buy without registering.
 * Created once (by the 013 migration, or here on first use) and never duplicated: a unique index on
 * `systemKey` guarantees one record. It can't be renamed, archived, given credit or a sign-in, and a
 * sale to it must be paid in full (the server refuses any debt, with no override).
 */
export const WALKING = "walking-customer";
export const WALKING_NAME = "Walking Customer";

export const isWalkingCustomer = (c) => c?.systemKey === WALKING;
/** Old walk-in invoices have no customer at all; new ones point at Walking Customer. */
export const isWalkInSale = (s) => !s?.customer || s?.walkIn === true;

export async function walkingCustomer(user) {
    const find = () => Customer.findOne({ systemKey: WALKING }).lean();
    const existing = await find();
    if (existing) return existing;
    try {
        return await Customer.findOneAndUpdate(
            { systemKey: WALKING },
            {
                $setOnInsert: {
                    systemKey: WALKING,
                    name: WALKING_NAME,
                    normalizedName: normalizeName(WALKING_NAME),
                    phone: "",
                    phoneDigits: "",
                    address: "",
                    notes: "System customer for walk-in sales. Always pays in full.",
                    createdBy: user._id,
                    createdByName: "System",
                    creditAllowed: false,
                    accountStatus: "active",
                    isArchived: false,
                },
            },
            { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
        ).lean();
    } catch (err) {
        if (err?.code === 11000) return find(); // created at the same moment by another request
        throw err;
    }
}

/** Refuse changes that would break the system customer. */
export function guardSystemCustomer(c, what) {
    if (!isWalkingCustomer(c)) return;
    const text = {
        rename: "Walking Customer is a system record — its name can't be changed.",
        archive: "Walking Customer is a system record and is always available — it can't be archived or deleted.",
        credit: "Walking Customer always pays in full — it can't be given credit or a debt limit.",
        login: "Walking Customer is a system record — it can't have a sign-in.",
        payment: "Walking Customer has no account to pay into — walk-in sales are paid in full at the till.",
        discount: "Walking Customer is a system record — it can't have a customer discount.",
    }[what];
    throw badRequest(text);
}
