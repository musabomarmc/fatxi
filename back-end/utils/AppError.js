/** An error that is safe to show to the client. Anything else becomes a generic 500. */
export class AppError extends Error {
    constructor(status, code, message, details) {
        super(message);
        this.status = status;
        this.code = code;
        this.details = details;
        this.expose = true;
    }
}

export const badRequest = (message = "Invalid request", details) => new AppError(400, "BAD_REQUEST", message, details);
export const unauthorized = (message = "Authentication required") => new AppError(401, "UNAUTHORIZED", message);
export const forbidden = (message = "You don't have permission to do that") => new AppError(403, "FORBIDDEN", message);
export const notFound = (message = "Not found") => new AppError(404, "NOT_FOUND", message);
export const conflict = (message, details) => new AppError(409, "CONFLICT", message, details);
export const tooMany = (message = "Too many requests. Please try again later.") => new AppError(429, "RATE_LIMITED", message);
