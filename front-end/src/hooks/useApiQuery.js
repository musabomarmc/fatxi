import { useEffect, useState, useSyncExternalStore } from "react";
import { api } from "../lib/api.js";

/**
 * Tiny stale-while-revalidate cache for GET requests.
 *  - Revisiting a page renders cached data instantly while a fresh copy loads in the background.
 *  - Concurrent requests for the same path are de-duplicated.
 *  - Call invalidate(prefix) after a mutation; mounted queries under that prefix refetch.
 * All fetch state lives in this store (not component state), so components just subscribe.
 */
const store = new Map(); // path -> { data, at, error, fetching }
const inflight = new Map(); // path -> Promise
const subscribers = new Set();
const emit = () => subscribers.forEach((fn) => fn());
const write = (path, patch) => {
    store.set(path, { ...store.get(path), ...patch });
    emit();
};
const subscribe = (fn) => {
    subscribers.add(fn);
    return () => subscribers.delete(fn);
};

export function fetchQuery(path) {
    if (inflight.has(path)) return inflight.get(path);
    const promise = api
        .get(path)
        .then((data) => write(path, { data, at: Date.now(), error: null, fetching: false }))
        .catch((error) => write(path, { error, fetching: false, at: Date.now() }))
        .finally(() => inflight.delete(path));
    inflight.set(path, promise);
    write(path, { fetching: true });
    return promise;
}

/** Mark matching queries stale; mounted ones refetch, others refetch on next mount. */
export function invalidate(prefix = "") {
    for (const [key, entry] of store) if (key.startsWith(prefix)) store.set(key, { ...entry, at: 0 });
    emit();
}
export const clearQueryCache = () => {
    store.clear();
    emit();
};
export const setQueryData = (path, updater) => write(path, { data: typeof updater === "function" ? updater(store.get(path)?.data) : updater, at: Date.now() });

/**
 * @param {string|null} path  API path (null disables the query)
 * @param {{ staleMs?: number }} [options]
 */
export function useApiQuery(path, { staleMs = 30_000 } = {}) {
    const entry = useSyncExternalStore(subscribe, () => (path ? store.get(path) : undefined));

    // Keep showing the previous path's data while a new path (page, filter) loads.
    const [previous, setPrevious] = useState(undefined);
    if (entry?.data !== undefined && entry.data !== previous) setPrevious(entry.data);

    useEffect(() => {
        if (!path) return;
        const stale = !entry || (!entry.fetching && Date.now() - (entry.at ?? 0) > staleMs);
        if (stale) fetchQuery(path);
    }, [path, entry, staleMs]);

    const data = entry?.data ?? previous;
    const error = entry?.data === undefined ? entry?.error ?? null : null;
    return {
        data,
        error,
        loading: Boolean(path) && data === undefined && !error,
        fetching: Boolean(entry?.fetching),
        reload: () => path && fetchQuery(path),
        setData: (updater) => path && setQueryData(path, updater),
    };
}
