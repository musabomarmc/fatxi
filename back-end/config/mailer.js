import nodemailer from "nodemailer";
import { env } from "./env.js";
import { logger } from "../utils/logger.js";

/**
 * Transport selection:
 *  1. SMTP_HOST set            → generic SMTP
 *  2. EMAIL + EMAIL_PASSWORD   → Gmail (backwards compatible with the original project)
 *  3. development / test       → no real email; messages are printed to the server console
 *  4. production, unconfigured → email disabled; callers get a clear error
 */
function createTransport() {
    // Safety net: test runs never talk to a real mail server, whatever the environment says.
    // NODE_TEST_CONTEXT is set by `node --test` itself, so this holds even if NODE_ENV is wrong.
    if (env.isTest || process.env.NODE_TEST_CONTEXT) return null;
    if (env.mail.host) {
        return nodemailer.createTransport({
            host: env.mail.host,
            port: env.mail.port ?? 587,
            secure: env.mail.secure,
            auth: env.mail.user ? { user: env.mail.user, pass: env.mail.pass } : undefined,
        });
    }
    if (env.mail.gmailLegacy) {
        return nodemailer.createTransport({ service: "gmail", auth: { user: env.mail.user, pass: env.mail.pass } });
    }
    return null;
}

const transport = createTransport();
export const mailMode = transport ? "smtp" : env.isProd ? "disabled" : "console";

/** Test runs only: every message "sent" is kept here so tests can follow links in emails. */
export const testOutbox = [];

export async function sendMail({ to, subject, text, html }) {
    if ((env.isTest || process.env.NODE_TEST_CONTEXT) && !transport) {
        testOutbox.push({ to, subject, text, html, at: new Date() });
        return { delivered: false, test: true };
    }
    if (transport) {
        await transport.sendMail({ from: env.mail.from, to, subject, text, html });
        return { delivered: true };
    }
    if (mailMode === "console") {
        if (!env.isTest) {
            logger.warn(`[dev mail — not actually sent] To: ${to} | ${subject}`);
            // Printed directly (not through the redacting logger) so codes are usable during local development.
            console.log(`\n----- DEV EMAIL -----\nTo: ${to}\nSubject: ${subject}\n\n${text}\n---------------------\n`);
        }
        return { delivered: false, devConsole: true };
    }
    throw new Error("Email is not configured on the server");
}
