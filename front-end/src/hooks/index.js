import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export { useApiQuery, invalidate, clearQueryCache, setQueryData } from "./useApiQuery.js";

/**
 * Wrap an async action with loading + error state. Field errors from the API are exposed
 * for forms; `run` resolves to the result or `undefined` when it failed.
 */
export function useAction(fn) {
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const fnRef = useRef(fn);
    useLayoutEffect(() => {
        fnRef.current = fn;
    });
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);

    const run = useCallback(async (...args) => {
        setLoading(true);
        setError(null);
        try {
            return await fnRef.current(...args);
        } catch (err) {
            if (mounted.current) setError(err);
            return undefined;
        } finally {
            if (mounted.current) setLoading(false);
        }
    }, []);

    return { run, loading, error, fieldErrors: error?.fields ?? {}, reset: () => setError(null) };
}

export function useMediaQuery(query) {
    const get = () => typeof window !== "undefined" && window.matchMedia(query).matches;
    const [matches, setMatches] = useState(get);
    useEffect(() => {
        const mql = window.matchMedia(query);
        const onChange = () => setMatches(mql.matches);
        onChange();
        mql.addEventListener("change", onChange);
        return () => mql.removeEventListener("change", onChange);
    }, [query]);
    return matches;
}

export function useDebounce(value, ms = 300) {
    const [debounced, setDebounced] = useState(value);
    useEffect(() => {
        const t = setTimeout(() => setDebounced(value), ms);
        return () => clearTimeout(t);
    }, [value, ms]);
    return debounced;
}

/** Element width via ResizeObserver (charts use it to render crisp, responsive SVG). */
export function useMeasure() {
    const ref = useRef(null);
    const [size, setSize] = useState({ width: 0, height: 0 });
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const update = () => setSize({ width: el.clientWidth, height: el.clientHeight });
        update();
        const ro = new ResizeObserver(update);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    return [ref, size];
}

/** Global keyboard shortcut, e.g. useHotkey("mod+k", open). Ignored while typing in fields (except mod combos). */
export function useHotkey(combo, handler) {
    const handlerRef = useRef(handler);
    useLayoutEffect(() => {
        handlerRef.current = handler;
    });
    useEffect(() => {
        const parts = combo.toLowerCase().split("+");
        const key = parts.pop();
        const mod = parts.includes("mod");
        const shift = parts.includes("shift");
        const onKey = (e) => {
            if (e.key?.toLowerCase() !== key) return;
            if (mod !== (e.metaKey || e.ctrlKey) || shift !== e.shiftKey) return;
            const t = e.target;
            const typing = t?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName);
            if (typing && !mod) return;
            e.preventDefault();
            handlerRef.current(e);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [combo]);
}

/** Sets document.title as "Page · App"; the notification provider prefixes the unread count. */
export function useDocumentTitle(title) {
    useEffect(() => {
        if (!title) return;
        document.documentElement.dataset.pageTitle = title;
        window.dispatchEvent(new Event("pagetitle"));
    }, [title]);
}

/** Countdown in seconds (e.g. "resend code in 42s"). */
export function useCountdown() {
    const [left, setLeft] = useState(0);
    useEffect(() => {
        if (left <= 0) return;
        const t = setTimeout(() => setLeft((n) => n - 1), 1000);
        return () => clearTimeout(t);
    }, [left]);
    return [left, setLeft];
}

/** Re-render every `ms` so relative times ("2 minutes ago") stay current. */
export function useNow(ms = 60_000) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), ms);
        return () => clearInterval(t);
    }, [ms]);
    return now;
}
