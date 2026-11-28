import { Accessibility, Contrast, Eye, Link2, Type } from "lucide-react";
import { useDocumentTitle } from "../../hooks/index.js";
import { usePreferences } from "../../providers/PreferencesProvider.jsx";
import { Alert, Segmented, Select, SettingRow, Switch } from "../../components/ui/index.js";
import { SettingsCard } from "./SettingsLayout.jsx";
import { tx } from "../../i18n/tx.js";

export function PrivacySettings() {
    useDocumentTitle(tx("Privacy"));
    const { prefs, update } = usePreferences();
    const p = prefs.privacy;
    return (
        <>
            <SettingsCard title={tx("Profile privacy")} description={tx("Control what other members can see about you.")} icon={Eye}>
                <SettingRow title={tx("Profile visibility")} description={tx("Who can view your profile page.")} htmlFor="pref-visibility">
                    <Select
                        id="pref-visibility"
                        value={p.profileVisibility}
                        onChange={(e) => update({ privacy: { profileVisibility: e.target.value } })}
                        className="sm:w-48"
                        options={[
                            { value: "public", label: tx("Everyone") },
                            { value: "members", label: tx("Signed-in members") },
                            { value: "private", label: tx("Only me") },
                        ]}
                    />
                </SettingRow>
                <SettingRow title={tx("Show email on profile")} description={tx("Let others see your email address.")}>
                    <Switch checked={p.showEmail} onChange={(v) => update({ privacy: { showEmail: v } })} label={tx("Show email on profile")} />
                </SettingRow>
                <SettingRow title={tx("Activity status")} description={tx("Show when you were last active.")}>
                    <Switch checked={p.activityStatus} onChange={(v) => update({ privacy: { activityStatus: v } })} label={tx("Activity status")} />
                </SettingRow>
            </SettingsCard>
            <Alert tone="info" title={tx("Where these apply")}>
                {tx("Whenever another person views your profile, these rules are enforced by the server. Your phone number is never shown to others, and administrators can always see your full profile.")}
            </Alert>
        </>
    );
}

export function AccessibilitySettings() {
    useDocumentTitle(tx("Accessibility"));
    const { prefs, update } = usePreferences();
    const a = prefs.accessibility;
    return (
        <SettingsCard title={tx("Accessibility")} description={tx("Make the interface easier to read and use. Applied instantly on every device you sign in to.")} icon={Accessibility}>
            <SettingRow title={<span className="flex items-center gap-2"><Type className="size-4 text-fg-subtle" aria-hidden />{tx("Text size")}</span>} description={tx("Scales all text and spacing.")}>
                <Segmented
                    label={tx("Text size")}
                    value={a.fontScale}
                    onChange={(v) => update({ accessibility: { fontScale: v } }, { silent: true })}
                    options={[
                        { value: "sm", label: tx("Small") },
                        { value: "md", label: tx("Default") },
                        { value: "lg", label: tx("Large") },
                    ]}
                />
            </SettingRow>
            <SettingRow title={<span className="flex items-center gap-2"><Contrast className="size-4 text-fg-subtle" aria-hidden />{tx("Increase contrast")}</span>} description={tx("Darker secondary text and stronger borders.")}>
                <Switch checked={a.highContrast} onChange={(v) => update({ accessibility: { highContrast: v } }, { silent: true })} label={tx("Increase contrast")} />
            </SettingRow>
            <SettingRow title={<span className="flex items-center gap-2"><Link2 className="size-4 text-fg-subtle" aria-hidden />{tx("Underline links")}</span>} description={tx("Make links distinguishable without relying on color.")}>
                <Switch checked={a.underlineLinks} onChange={(v) => update({ accessibility: { underlineLinks: v } }, { silent: true })} label={tx("Underline links")} />
            </SettingRow>
            <SettingRow title={tx("Reduce motion")} description={tx("Turn off non-essential animation (also in Appearance → Motion).")}>
                <Switch checked={prefs.motion === "reduced"} onChange={(v) => update({ motion: v ? "reduced" : "system" }, { silent: true })} label={tx("Reduce motion")} />
            </SettingRow>
            <div className="py-4 text-sm text-fg-muted last:pb-0">
                {tx("Keyboard: press")} <kbd className="rounded border border-line px-1 text-xs">Ctrl</kbd> + <kbd className="rounded border border-line px-1 text-xs">K</kbd> {tx("(or")} <kbd className="rounded border border-line px-1 text-xs">/</kbd>{tx(") anywhere to search, and")} <kbd className="rounded border border-line px-1 text-xs">Tab</kbd> {tx("from the top of any page to skip to content.")}
            </div>
        </SettingsCard>
    );
}
