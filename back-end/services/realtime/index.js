// @ts-check
import { env } from "../../config/env.js";
import { createMemoryBus } from "./memory.driver.js";

/**
 * Real-time message bus used to fan out live events (e.g. new notifications) to the SSE
 * connections of a user. Every driver implements:
 *
 *   publish(channel, message)          → void | Promise<void>   (message is JSON-serialisable)
 *   subscribe(channel, handler)        → unsubscribe()           (handler(message) per event)
 *   listenerCount(channel)             → number                  (local listeners, diagnostics)
 *
 * "memory" works for a single API instance. To run several instances behind a load balancer,
 * add a driver backed by a shared broker (Redis pub/sub is the usual choice — see ARCHITECTURE.md
 * → "Scaling real-time") and set REALTIME_DRIVER. Nothing outside this folder changes.
 */
/** @type {Record<string, () => import("../../types.js").RealtimeBus>} */
const drivers = {
    memory: createMemoryBus,
};

export const bus = drivers[env.realtimeDriver]();
