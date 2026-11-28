import { useMemo } from "react";
import { Clock, Globe2, Languages } from "lucide-react";
import { useDocumentTitle } from "../../hooks/index.js";
import { LANGUAGES } from "../../i18n/index.js";
import { deviceTimeZone } from "../../lib/format.js";
import { useFormat, usePreferences } from "../../providers/PreferencesProvider.jsx";
import { Segmented, Select, SettingRow } from "../../components/ui/index.js";
import { SettingsCard } from "./SettingsLayout.jsx";
import { tx } from "../../i18n/tx.js";

function timeZones() {
    try {
        return Intl.supportedValuesOf("timeZone");
    } catch {
        return ["UTC", "Europe/London", "America/New_York", "America/Los_Angeles", "Africa/Nairobi", "Asia/Dubai", "Asia/Tokyo"];
    }
}

export default function GeneralSettings() {
    useDocumentTitle(tx("General settings"));
    const { prefs, update } = usePreferences();
    const fmt = useFormat();
    const zones = useMemo(() => timeZones(), []);
    const now = new Date();

    return (
        <>
            <SettingsCard title={tx("Language & region")} description={tx("How the app speaks to you and formats dates.")} icon={Languages}>
                <SettingRow title={tx("Language")} description={tx("Interface language. Untranslated text falls back to English.")} htmlFor="pref-language">
                    <Select id="pref-language" value={prefs.language} onChange={(e) => update({ language: e.target.value })} className="sm:w-48" options={LANGUAGES.map((l) => ({ value: l.code, label: l.label }))} />
                </SettingRow>
                <SettingRow title={tx("Time zone")} description={tx("Used for dates, times and quiet hours. Your device is set to {{v0}}.", { v0: deviceTimeZone() })} htmlFor="pref-tz">
                    <Select id="pref-tz" value={prefs.timezone} onChange={(e) => update({ timezone: e.target.value })} className="sm:w-64">
                        <option value="auto">{tx("Automatic (")}{deviceTimeZone()})</option>
                        {zones.map((z) => (
                            <option key={z} value={z}>
                                {z.replace(/_/g, " ")}
                            </option>
                        ))}
                    </Select>
                </SettingRow>
                <SettingRow title={tx("Week starts on")}>
                    <Segmented
                        label={tx("Week starts on")}
                        value={prefs.weekStart}
                        onChange={(v) => update({ weekStart: v })}
                        options={[
                            { value: "monday", label: tx("Monday") },
                            { value: "sunday", label: tx("Sunday") },
                        ]}
                    />
                </SettingRow>
            </SettingsCard>

            <SettingsCard title={tx("Date & time format")} icon={Clock}>
                <SettingRow title={tx("Date format")} htmlFor="pref-date">
                    <Select
                        id="pref-date"
                        value={prefs.dateFormat}
                        onChange={(e) => update({ dateFormat: e.target.value })}
                        className="sm:w-56"
                        options={[
                            { value: "medium", label: tx("Medium — {{v0}}", { v0: new Intl.DateTimeFormat(fmt.locale, { dateStyle: "medium" }).format(now) }) },
                            { value: "short", label: tx("Short — {{v0}}", { v0: new Intl.DateTimeFormat(fmt.locale, { dateStyle: "short" }).format(now) }) },
                            { value: "iso", label: tx("ISO — {{v0}}", { v0: now.toISOString().slice(0, 10) }) },
                        ]}
                    />
                </SettingRow>
                <SettingRow title={tx("Time format")}>
                    <Segmented
                        label={tx("Time format")}
                        value={prefs.timeFormat}
                        onChange={(v) => update({ timeFormat: v })}
                        options={[
                            { value: "12h", label: tx("12-hour") },
                            { value: "24h", label: tx("24-hour") },
                        ]}
                    />
                </SettingRow>
                <div className="flex items-center gap-3 py-4 last:pb-0">
                    <Globe2 className="size-4 text-fg-subtle" aria-hidden />
                    <p className="text-sm text-fg-muted">
                        {tx("Preview:")} <span className="font-medium text-fg">{fmt.dateTime(now)}</span> ({fmt.timeZone.replace(/_/g, " ")})
                    </p>
                </div>
            </SettingsCard>
        </>
    );
}
