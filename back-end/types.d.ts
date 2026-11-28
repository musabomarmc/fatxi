/**
 * Type contracts for the foundation's extension points. These describe what modules and
 * drivers must implement; JavaScript files reference them via JSDoc, e.g.
 *   /** @type {import("../types.js").StorageDriver} *\/
 * Checked by `npm run typecheck` (see tsconfig.json). Keep in sync with ARCHITECTURE.md.
 */

export type Channel = "inApp" | "email" | "push";

export interface NotificationCategory {
    /** Lowercase id, e.g. "orders". */
    id: string;
    label: string;
    description?: string;
    defaults?: Partial<Record<Channel, boolean>>;
    /** Channels the user can't turn off (e.g. in-app security alerts). */
    locked?: Channel[];
}

/** Hooks a module may register. Results of exportData are merged into the user's data export. */
export interface ModuleHooks {
    exportData?: (userId: unknown) => Promise<Record<string, unknown>>;
    userDeleted?: (userId: unknown) => Promise<unknown>;
}

/** Default export of back-end/modules/<id>/index.js */
export interface FoundationModule {
    id: string;
    routes?: { path: string; router: import("express").Router }[];
    permissions?: Record<string, string[]>;
    notificationCategories?: NotificationCategory[];
    auditActions?: Record<string, string>;
    hooks?: ModuleHooks;
}

/** Real-time bus driver (services/realtime). */
export interface RealtimeBus {
    publish(channel: string, message: unknown): void | Promise<void>;
    subscribe(channel: string, handler: (message: any) => void): () => void;
    listenerCount(channel: string): number;
}

/** File storage driver (services/storage). */
export interface StorageDriver {
    put(key: string, buffer: Buffer): Promise<void>;
    stream(key: string): NodeJS.ReadableStream;
    remove(key: string): Promise<void>;
}

/** Stored one-time code sub-document. */
export interface CodeEntry {
    hash?: string;
    expiresAt?: Date;
    attempts: number;
}
