import { useEffect, useRef, useState } from "react";
import { useConfig } from "../../providers/ConfigProvider.jsx";
import { usePreferences } from "../../providers/PreferencesProvider.jsx";
import { tx } from "../../i18n/tx.js";

const SCRIPT = "https://accounts.google.com/gsi/client";
let scriptPromise = null;
const loadScript = () =>
    (scriptPromise ??= new Promise((resolve, reject) => {
        const s = Object.assign(document.createElement("script"), { src: SCRIPT, async: true, defer: true });
        s.onload = resolve;
        s.onerror = () => {
            scriptPromise = null;
            reject(new Error(tx("Couldn't load Google sign-in")));
        };
        document.head.appendChild(s);
    }));

/**
 * "Sign in with Google" — only rendered when the server has GOOGLE_CLIENT_ID configured.
 * The returned ID token is verified on the server against Google's public keys.
 */
export function GoogleButton({ onCredential, text = "signin_with" }) {
    const { config } = useConfig();
    const { resolvedTheme } = usePreferences();
    const ref = useRef(null);
    const cb = useRef(onCredential);
    useEffect(() => {
        cb.current = onCredential;
    });
    const [failed, setFailed] = useState(false);
    const clientId = config?.google?.clientId;

    useEffect(() => {
        if (!clientId) return;
        let cancelled = false;
        loadScript()
            .then(() => {
                if (cancelled || !ref.current) return;
                window.google.accounts.id.initialize({ client_id: clientId, callback: (r) => cb.current(r.credential), ux_mode: "popup" });
                window.google.accounts.id.renderButton(ref.current, {
                    theme: resolvedTheme === "dark" ? "filled_black" : "outline",
                    size: "large",
                    shape: "pill",
                    text,
                    width: Math.min(400, ref.current.clientWidth || 360),
                });
            })
            .catch(() => setFailed(true));
        return () => {
            cancelled = true;
        };
    }, [clientId, resolvedTheme, text]);

    if (!clientId || failed) return null;
    return (
        <>
            <div ref={ref} className="flex h-11 w-full justify-center [color-scheme:normal]" />
            <div className="my-6 flex items-center gap-3 text-xs text-fg-subtle">
                <span className="h-px flex-1 bg-line" />
                {tx("or continue with email")}
                <span className="h-px flex-1 bg-line" />
            </div>
        </>
    );
}
