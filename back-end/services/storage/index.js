import { env } from "../../config/env.js";
import { createLocalDriver } from "./local.driver.js";

/**
 * Storage abstraction. Every driver implements:
 *   put(key, buffer)      → Promise<void>
 *   stream(key)           → Readable (throws ENOENT if missing)
 *   remove(key)           → Promise<void>   (no error if missing)
 *
 * To use S3/R2/GCS: add e.g. s3.driver.js implementing the same three methods, register it
 * below, and set STORAGE_DRIVER. Nothing else in the codebase touches the filesystem.
 */
const drivers = {
    local: () => createLocalDriver(env.uploadDir),
};

export const storage = drivers[env.storageDriver]();
