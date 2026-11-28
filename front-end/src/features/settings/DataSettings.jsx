import { useState } from "react";
import { Database, Download, Plug, RotateCcw, Trash2 } from "lucide-react";
import { api } from "../../lib/api.js";
import { downloadBlob, storage } from "../../lib/utils.js";
import { clearQueryCache, useAction, useDocumentTitle } from "../../hooks/index.js";
import { useConfig } from "../../providers/ConfigProvider.jsx";
import { DEFAULT_PREFERENCES, usePreferences } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Badge, Button, ConfirmDialog, SettingRow } from "../../components/ui/index.js";
import { SettingsCard } from "./SettingsLayout.jsx";
import { tx } from "../../i18n/tx.js";

export default function DataSettings() {
    useDocumentTitle(tx("Data"));
    const toast = useToast();
    const { update } = usePreferences();
    const { config } = useConfig();
    const [confirmReset, setConfirmReset] = useState(false);

    const exportData = useAction(async () => {
        try {
            const res = await api.get("/me/export", { raw: true });
            if (!res.ok) throw new Error(res.status === 429 ? "You've exported recently. Please try again later." : "Export failed. Please try again.");
            const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") || "")?.[1] || "account-export.json";
            downloadBlob(await res.blob(), name);
            toast.success(tx("Export downloaded"), tx("A JSON file with your profile, sessions, notifications and activity."));
        } catch (err) {
            toast.fromError(err, "Couldn't export data");
        }
    });

    const reset = useAction(async () => {
        if (await update(DEFAULT_PREFERENCES, { silent: true })) toast.success(tx("Preferences reset to defaults"));
        setConfirmReset(false);
    });

    const google = config?.google;

    return (
        <>
            <SettingsCard title={tx("Your data")} description={tx("You own your data. Download a copy at any time.")} icon={Database}>
                <SettingRow title={tx("Export account data")} description={tx("Profile, preferences, sessions, notifications, activity log and data from enabled modules, as JSON. Secrets are never included.")}>
                    <Button variant="secondary" size="sm" leftIcon={Download} onClick={() => exportData.run()} loading={exportData.loading}>
                        {tx("Download")}
                    </Button>
                </SettingRow>
            </SettingsCard>

            <SettingsCard title={tx("Sign-in methods")} description={tx("Ways to sign in to your account besides your password.")} icon={Plug}>
                <SettingRow title={tx("Google sign-in")} description={google ? tx("Available. Sign in with Google from the sign-in page to link it to your account (matched by email).") : tx("Not configured on this server (set GOOGLE_CLIENT_ID).")}>
                    {google ? <Badge tone="success">{tx("Available")}</Badge> : <Badge>{tx("Not configured")}</Badge>}
                </SettingRow>
            </SettingsCard>

            <SettingsCard title={tx("Advanced")} icon={RotateCcw}>
                <SettingRow title={tx("Reset preferences")} description={tx("Restore appearance, regional, notification, privacy and accessibility settings to their defaults.")}>
                    <Button variant="secondary" size="sm" leftIcon={RotateCcw} onClick={() => setConfirmReset(true)}>
                        {tx("Reset")}
                    </Button>
                </SettingRow>
                <SettingRow title={tx("Clear local data")} description={tx("Clear cached data and UI preferences stored in this browser. Your account isn't affected.")}>
                    <Button
                        variant="secondary"
                        size="sm"
                        leftIcon={Trash2}
                        onClick={() => {
                            clearQueryCache();
                            ["ui-prefs", "guest-prefs", "lang"].forEach(storage.remove);
                            toast.success(tx("Local data cleared"));
                        }}
                    >
                        {tx("Clear")}
                    </Button>
                </SettingRow>
            </SettingsCard>

            <ConfirmDialog
                open={confirmReset}
                onClose={() => setConfirmReset(false)}
                onConfirm={() => reset.run()}
                loading={reset.loading}
                tone="warning"
                title={tx("Reset all preferences?")}
                description={tx("Your theme, language, notification and accessibility choices will return to their defaults. Your profile and security settings are not affected.")}
                confirmLabel={tx("Reset preferences")}
            />
        </>
    );
}
