// @ts-check
import { EventEmitter } from "node:events";

/**
 * In-process bus: correct for one API instance.
 * @returns {import("../../types.js").RealtimeBus}
 */
export function createMemoryBus() {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(0);
    return {
        publish: (/** @type {string} */ channel, /** @type {unknown} */ message) => {
            emitter.emit(channel, message);
        },
        subscribe: (/** @type {string} */ channel, /** @type {(m: any) => void} */ handler) => {
            emitter.on(channel, handler);
            return () => emitter.off(channel, handler);
        },
        listenerCount: (/** @type {string} */ channel) => emitter.listenerCount(channel),
    };
}
