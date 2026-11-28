import { z } from "zod";
import { AppError } from "../utils/AppError.js";

/**
 * Validate and coerce request input with zod. Parsed values land on req.valid.{body,query,params};
 * handlers must read from there (never from raw req.body) so unknown fields are always stripped.
 */
export const validate = (schemas) => (req, res, next) => {
    req.valid = {};
    for (const part of ["params", "query", "body"]) {
        if (!schemas[part]) continue;
        const result = schemas[part].safeParse(req[part] ?? {});
        if (!result.success) {
            const fields = {};
            for (const issue of result.error.issues) {
                const key = issue.path.join(".") || part;
                fields[key] ??= issue.message;
            }
            return next(new AppError(400, "VALIDATION_ERROR", "Please check the highlighted fields.", { fields }));
        }
        req.valid[part] = result.data;
    }
    next();
};

// Shared field schemas
export const fields = {
    email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address").max(200)),
    password: z
        .string()
        .min(8, "Use at least 8 characters")
        .max(128, "Use at most 128 characters")
        .refine((v) => /[a-z]/.test(v) && /[A-Z]/.test(v), "Include upper- and lower-case letters")
        .refine((v) => /\d/.test(v), "Include at least one number"),
    anyPassword: z.string().min(1, "Password is required").max(128),
    name: z.string().trim().min(1, "Required").max(60),
    code6: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code"),
    objectId: z.string().regex(/^[a-f0-9]{24}$/i, "Invalid id"),
};

/** Route params `{ id }` holding a MongoDB ObjectId. */
export const idParam = z.object({ id: fields.objectId });

/** An optional ObjectId filter; an empty string (e.g. "All" in a select) counts as not set. */
export const optionalId = fields.objectId.optional().or(z.literal("").transform(() => undefined));

/**
 * Query fields for paged lists: ?page=&limit=. Each list picks its own page size.
 * Usage: validate({ query: z.object({ ...paginationQuery(), search: … }) })
 */
export const paginationQuery = ({ defaultLimit = 25, maxLimit = 200, maxPage = 10_000 } = {}) => ({
    page: z.coerce.number().int().min(1).max(maxPage).default(1),
    limit: z.coerce.number().int().min(5).max(maxLimit).default(defaultLimit),
});
