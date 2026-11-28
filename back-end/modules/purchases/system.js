import { badRequest } from "../../utils/AppError.js";
import { normalizeName } from "../products/lib/names.js";
import { Supplier } from "./models.js";

/**
 * "Unknown Supplier": the permanent system supplier for goods whose supplier isn't known.
 * Created once (013 migration, or here on first use), never duplicated (unique `systemKey`), and
 * it can't be renamed or archived.
 */
export const UNKNOWN = "unknown-supplier";
export const UNKNOWN_NAME = "Unknown Supplier";

export const isUnknownSupplier = (s) => s?.systemKey === UNKNOWN;

export async function unknownSupplier(user) {
    const find = () => Supplier.findOne({ systemKey: UNKNOWN }).lean();
    const existing = await find();
    if (existing) return existing;
    try {
        return await Supplier.findOneAndUpdate(
            { systemKey: UNKNOWN },
            {
                $setOnInsert: {
                    systemKey: UNKNOWN,
                    name: UNKNOWN_NAME,
                    normalizedName: normalizeName(UNKNOWN_NAME),
                    phone: "",
                    phoneDigits: "",
                    address: "",
                    notes: "System supplier for goods whose supplier isn't known.",
                    createdBy: user._id,
                    createdByName: "System",
                    isArchived: false,
                },
            },
            { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
        ).lean();
    } catch (err) {
        if (err?.code === 11000) return find();
        throw err;
    }
}

export function guardSystemSupplier(s, what) {
    if (!isUnknownSupplier(s)) return;
    throw badRequest(what === "rename" ? "Unknown Supplier is a system record — its name can't be changed." : "Unknown Supplier is a system record and is always available — it can't be archived or deleted.");
}
