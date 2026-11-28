import "dotenv/config";
import { z } from "zod";

/**
 * Centralised, validated environment configuration.
 * Every other module reads configuration from here — never from process.env directly.
 */
const bool = z
    .enum(["true", "false", "1", "0", ""])
    .optional()
    .transform((v) => v === "true" || v === "1");
/** Boolean flag with a default when unset. */
const flag = (fallback) =>
    z
        .enum(["true", "false", "1", "0", ""])
        .optional()
        .transform((v) => (v === undefined || v === "" ? fallback : v === "true" || v === "1"));

const schema = z.object({
    NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
    PORT: z.coerce.number().int().positive().default(4000),
    APP_NAME: z.string().default("Foundation"),
    APP_URL: z.url().default("http://localhost:5173"),
    TRUST_PROXY: z.string().optional(),

    // Database (MONGOOSE_URL kept for backwards compatibility with the original project)
    MONGODB_URI: z.string().optional(),
    MONGOOSE_URL: z.string().optional(),
    USE_MEMORY_DB: bool,

    // Secrets
    JWT_SECRET: z.string().optional(),
    ENCRYPTION_KEY: z.string().optional(),

    // Email — generic SMTP, or the legacy Gmail EMAIL / EMAIL_PASSWORD pair
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().optional(),
    SMTP_SECURE: bool,
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    EMAIL: z.string().optional(),
    EMAIL_PASSWORD: z.string().optional(),
    MAIL_FROM: z.string().optional(),

    // Web push (generate with `npm run setup` or `npx web-push generate-vapid-keys`)
    VAPID_PUBLIC_KEY: z.string().optional(),
    VAPID_PRIVATE_KEY: z.string().optional(),
    VAPID_SUBJECT: z.string().optional(),

    // Google sign-in (optional)
    GOOGLE_CLIENT_ID: z.string().optional(),

    // File storage ("local" ships with the foundation; add drivers in services/storage/)
    STORAGE_DRIVER: z.enum(["local"]).default("local"),
    UPLOAD_DIR: z.string().default("uploads"),

    // Backups: a full copy of the database + uploaded files (Admin → System → Backups)
    // Starting passwords for accounts created by staff. Everyone must choose their own at first sign-in.
    DEFAULT_CUSTOMER_PASSWORD: z.string().min(8).default("Cu12345678"),
    DEFAULT_EMPLOYEE_PASSWORD: z.string().min(8).default("Em12345678"),

    BACKUP_DIR: z.string().default("backups"),
    BACKUP_AUTO: flag(true), // one automatic backup every 24 hours
    BACKUP_KEEP: z.coerce.number().int().min(1).max(365).default(14), // automatic backups kept

    // Security hardening (on by default; tests turn the friction-adding ones off unless they test them)
    SECURITY_SUPER_ADMIN_2FA: flag(true), // super admins must set up two-step verification before using the app
    SECURITY_NEW_DEVICE_CHECK: flag(true), // sign-in from an unrecognised device needs an emailed code (or 2FA)
    SESSION_IDLE_MINUTES: z.coerce.number().int().min(5).max(7 * 24 * 60).default(120), // signed out after this long without activity
    SESSION_IDLE_REMEMBERED_DAYS: z.coerce.number().int().min(1).max(30).default(14), // same, for "remember me" sessions
    REAUTH_MINUTES: z.coerce.number().int().min(1).max(60).default(5), // how long a password re-check unlocks sensitive actions

    // Feature flags and optional modules
    FEATURE_REGISTRATION: flag(true),
    FEATURE_NOTIFICATIONS: flag(true),
    FEATURE_PUSH: flag(true),
    MODULES: z.string().default(""), // comma-separated folder names in back-end/modules (empty = core only)
    MIGRATE_ON_START: flag(true),
    // Live-update bus ("memory" = single instance; add a shared driver to scale out — see ARCHITECTURE.md)
    REALTIME_DRIVER: z.enum(["memory"]).default("memory"),

    // General API rate limit per client IP per 15 minutes (auth endpoints have their own stricter limits)
    RATE_LIMIT_API: z.coerce.number().int().min(100).default(3000),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
    console.error("Invalid environment configuration:");
    for (const issue of parsed.error.issues) console.error(`  - ${issue.path.join(".")}: ${issue.message}`);
    process.exit(1);
}

const raw = parsed.data;
const isTest = raw.NODE_ENV === "test";
const isProd = raw.NODE_ENV === "production";

let jwtSecret = raw.JWT_SECRET;
if (isTest && !jwtSecret) jwtSecret = "test-secret-test-secret-test-secret-0000";
if (!jwtSecret || jwtSecret.length < 32) {
    console.error(
        "JWT_SECRET is missing or shorter than 32 characters.\n" +
        "Run `npm run setup` to generate a .env file with strong secrets."
    );
    process.exit(1);
}

const mongoUri = raw.MONGODB_URI || raw.MONGOOSE_URL;
if (isProd && !mongoUri) {
    console.error("MONGODB_URI is required in production.");
    process.exit(1);
}

export const env = {
    nodeEnv: raw.NODE_ENV,
    isProd,
    isTest,
    isDev: raw.NODE_ENV === "development",
    port: raw.PORT,
    appName: raw.APP_NAME,
    appUrl: raw.APP_URL.replace(/\/$/, ""),
    trustProxy: raw.TRUST_PROXY,
    mongoUri,
    useMemoryDb: raw.USE_MEMORY_DB || (!mongoUri && !isProd),
    jwtSecret,
    encryptionKey: raw.ENCRYPTION_KEY || jwtSecret,
    mail: {
        host: raw.SMTP_HOST,
        port: raw.SMTP_PORT,
        secure: raw.SMTP_SECURE,
        user: raw.SMTP_USER || raw.EMAIL,
        pass: raw.SMTP_PASS || raw.EMAIL_PASSWORD,
        gmailLegacy: !raw.SMTP_HOST && Boolean(raw.EMAIL && raw.EMAIL_PASSWORD),
        from: raw.MAIL_FROM || raw.EMAIL || `${raw.APP_NAME} <no-reply@localhost>`,
    },
    push: {
        publicKey: raw.VAPID_PUBLIC_KEY,
        privateKey: raw.VAPID_PRIVATE_KEY,
        subject: raw.VAPID_SUBJECT || `mailto:admin@localhost`,
        enabled: Boolean(raw.VAPID_PUBLIC_KEY && raw.VAPID_PRIVATE_KEY) && raw.FEATURE_NOTIFICATIONS && raw.FEATURE_PUSH,
    },
    googleClientId: raw.GOOGLE_CLIENT_ID,
    storageDriver: raw.STORAGE_DRIVER,
    uploadDir: raw.UPLOAD_DIR,
    backup: { dir: raw.BACKUP_DIR, auto: raw.BACKUP_AUTO, keep: raw.BACKUP_KEEP },
    security: {
        // In tests these are opt-in (process.env.TEST_SECURITY=1), so unrelated tests keep their simple sign-in.
        superAdmin2fa: raw.SECURITY_SUPER_ADMIN_2FA && (!isTest || process.env.TEST_SECURITY === "1"),
        newDeviceCheck: raw.SECURITY_NEW_DEVICE_CHECK && (!isTest || process.env.TEST_SECURITY === "1"),
        idleMinutes: raw.SESSION_IDLE_MINUTES,
        idleRememberedDays: raw.SESSION_IDLE_REMEMBERED_DAYS,
        reauthMinutes: raw.REAUTH_MINUTES,
        reauth: !isTest || process.env.TEST_SECURITY === "1", // step-up checks (always on outside tests)
    },
    defaultPasswords: { customer: raw.DEFAULT_CUSTOMER_PASSWORD, employee: raw.DEFAULT_EMPLOYEE_PASSWORD },
    features: {
        registration: raw.FEATURE_REGISTRATION,
        notifications: raw.FEATURE_NOTIFICATIONS,
        push: raw.FEATURE_NOTIFICATIONS && raw.FEATURE_PUSH,
    },
    modules: raw.MODULES.split(",").map((m) => m.trim()).filter(Boolean),
    migrateOnStart: raw.MIGRATE_ON_START,
    rateLimitApi: raw.RATE_LIMIT_API,
    realtimeDriver: raw.REALTIME_DRIVER,
};
