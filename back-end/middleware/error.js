import multer from "multer";
import { logger } from "../utils/logger.js";

export function notFoundApi(req, res) {
    res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Endpoint not found" }, requestId: req.id });
}

/**
 * Central error handler. Only AppError messages reach the client; everything else becomes a
 * generic 500 so stack traces, queries and internals are never exposed.
 */
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
    let status = 500;
    let body = { code: "INTERNAL_ERROR", message: "Something went wrong. Please try again." };

    if (err?.expose && err.status) {
        status = err.status;
        body = { code: err.code, message: err.message, ...(err.details ? err.details : {}) };
    } else if (err instanceof multer.MulterError) {
        status = 400;
        body = { code: "UPLOAD_ERROR", message: err.code === "LIMIT_FILE_SIZE" ? "File is too large" : "Invalid upload" };
    } else if (err?.type === "entity.parse.failed") {
        status = 400;
        body = { code: "BAD_JSON", message: "Malformed JSON body" };
    } else if (err?.type === "entity.too.large") {
        status = 413;
        body = { code: "PAYLOAD_TOO_LARGE", message: "Request body is too large" };
    } else if (err?.code === 11000) {
        status = 409;
        const field = Object.keys(err.keyPattern || {})[0] || "value";
        body = { code: "CONFLICT", message: `That ${field} is already in use`, fields: { [field]: `This ${field} is already in use` } };
    }

    if (status >= 500) logger.error(`Unhandled error on ${req.method} ${req.originalUrl}`, { requestId: req.id, err });
    if (res.headersSent) return;
    res.status(status).json({ success: false, error: body, requestId: req.id });
}
