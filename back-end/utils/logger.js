import { env } from "../config/env.js";

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const minLevel = env.isTest ? LEVELS.error : env.isProd ? LEVELS.info : LEVELS.debug;
const SENSITIVE = /pass(word)?|token|secret|code|authorization|cookie|otp|key/i;

/** Recursively redact anything that looks like a credential before it reaches a log sink. */
export function redact(value, depth = 0) {
    if (depth > 4 || value == null || typeof value !== "object") return value;
    if (value instanceof Error) return { name: value.name, message: value.message, stack: env.isProd ? undefined : value.stack };
    const out = Array.isArray(value) ? [] : {};
    for (const [k, v] of Object.entries(value)) out[k] = SENSITIVE.test(k) ? "[redacted]" : redact(v, depth + 1);
    return out;
}

function write(level, msg, meta) {
    if (LEVELS[level] < minLevel) return;
    const safe = meta ? redact(meta) : undefined;
    if (env.isProd) {
        console[level === "debug" ? "log" : level](JSON.stringify({ level, time: new Date().toISOString(), msg, ...safe }));
    } else {
        const tag = { debug: "\x1b[90mDBG", info: "\x1b[36mINF", warn: "\x1b[33mWRN", error: "\x1b[31mERR" }[level];
        console[level === "debug" ? "log" : level](`${tag}\x1b[0m ${msg}`, safe ?? "");
    }
}

export const logger = {
    debug: (m, meta) => write("debug", m, meta),
    info: (m, meta) => write("info", m, meta),
    warn: (m, meta) => write("warn", m, meta),
    error: (m, meta) => write("error", m, meta),
};
