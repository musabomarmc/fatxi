/**
 * One-time project setup: creates a .env file with strong random secrets and VAPID keys.
 * Safe to re-run — an existing .env is never overwritten.
 *
 *   npm run setup
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as webpush from "web-push";

const root = path.resolve(import.meta.dirname, "..", "..");
const target = path.join(root, ".env");
const example = path.join(root, ".env.example");

// An empty .env (e.g. created by an editor) is treated as missing; anything else is never overwritten.
if (fs.existsSync(target) && fs.readFileSync(target, "utf8").trim() !== "") {
    console.log(".env already exists — leaving it untouched.");
    process.exit(0);
}

const vapid = webpush.generateVAPIDKeys();
const secret = () => crypto.randomBytes(48).toString("base64url");

let content = fs.readFileSync(example, "utf8");
const set = (key, value) => {
    content = content.replace(new RegExp(`^${key}=.*$`, "m"), `${key}=${value}`);
};
set("JWT_SECRET", secret());
set("ENCRYPTION_KEY", secret());
set("VAPID_PUBLIC_KEY", vapid.publicKey);
set("VAPID_PRIVATE_KEY", vapid.privateKey);

fs.writeFileSync(target, content, { mode: 0o600 });
console.log("Created .env with fresh secrets and VAPID keys.");
console.log("Next: set MONGODB_URI (or leave it empty to use an in-memory dev database), then run `npm run dev`.");
