/** Escape text so it can be used literally inside a RegExp (e.g. a user's search box input). */
export const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
