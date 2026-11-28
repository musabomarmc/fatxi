import mongoose from "mongoose";
import { env } from "./env.js";
import { logger } from "../utils/logger.js";

// Query-selector injection (e.g. { email: { $gt: "" } }) is prevented at the edge: every route
// validates input with zod into primitive types before it reaches a query (middleware/validate.js).
mongoose.set("strictQuery", true);

let memoryServer = null;

export async function connectDB(uri = env.mongoUri) {
    let target = uri;
    if (!target && env.useMemoryDb) {
        // Development convenience only — data is lost when the process exits.
        // A single-node replica set (not a standalone server) so multi-document transactions work.
        const { MongoMemoryReplSet } = await import("mongodb-memory-server");
        memoryServer = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
        target = memoryServer.getUri();
        logger.warn("No MONGODB_URI set — using an in-memory MongoDB. Data will NOT persist between restarts.");
    }
    const conn = await mongoose.connect(target);
    logger.info(`MongoDB connected (${conn.connection.host})`);
    return conn;
}

export async function disconnectDB() {
    await mongoose.disconnect();
    if (memoryServer) await memoryServer.stop();
}

export const dbState = () => ["disconnected", "connected", "connecting", "disconnecting"][mongoose.connection.readyState] ?? "unknown";
