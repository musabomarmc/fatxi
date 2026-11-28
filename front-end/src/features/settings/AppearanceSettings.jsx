import { motion } from "motion/react";
import { Check, Monitor, Moon, Palette, PanelLeft, Sparkles, Sun } from "lucide-react";
import { useDocumentTitle } from "../../hooks/index.js";
import { ACCENTS } from "@shared/preferences.js";
import { usePreferences } from "../../providers/PreferencesProvider.jsx";
import { Segmented, SettingRow, Switch } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { SettingsCard } from "./SettingsLayout.jsx";
import { tx, translated } from "../../i18n/tx.js";

const THEMES = translated([
    { value: "light", label: "Light", icon: Sun },
    { value: "dark", label: "Dark", icon: Moon },
    { value: "system", label: "System", icon: Monitor },
]);


/** Miniature app preview used on the theme cards. */
function ThemePreview({ mode }) {
    const dark = mode === "dark";
    const half = mode === "system";
    const pane = (d) => (
        <div className={cn("flex h-full gap-1.5 p-2", d ? "bg-[#0c1233]" : "bg-[#f0f2fb]")}>
            {/* The sidebar is night navy in both themes, like the app. */}
            <div className="w-1/4 space-y-1 rounded-md bg-[linear-gradient(180deg,#070c26,#050817)] p-1">
                <div className="h-1.5 rounded-full bg-[linear-gradient(90deg,#2f5bff,#8e2df5)]" />
                <div className="h-1.5 rounded-full bg-white/15" />
                <div className="h-1.5 rounded-full bg-white/15" />
            </div>
            <div className="flex-1 space-y-1.5">
                <div className={cn("h-5 rounded-md", d ? "bg-[#151c48]" : "bg-white")} />
                <div className="grid grid-cols-2 gap-1.5">
                    <div className={cn("h-6 rounded-md", d ? "bg-[#151c48]" : "bg-white")} />
                    <div className={cn("h-6 rounded-md", d ? "bg-[#151c48]" : "bg-white")} />
                </div>
            </div>
        </div>
    );
    if (half) {
        return (
            <div className="relative h-full">
                {pane(false)}
                <div className="absolute inset-0 [clip-path:polygon(100%_0,100%_100%,0_100%)]">{pane(true)}</div>
            </div>
        );
    }
    return pane(dark);
}

export default function AppearanceSettings() {
    useDocumentTitle(tx("Appearance"));
    const { prefs, update } = usePreferences();

    return (
        <>
            <SettingsCard title={tx("Theme")} description={tx("Choose how the interface looks. System follows your device setting.")} icon={Palette}>
                <div role="radiogroup" aria-label={tx("Theme")} className="grid grid-cols-3 gap-3 py-1">
                    {THEMES.map((t) => {
                        const active = prefs.theme === t.value;
                        return (
                            <button
                                key={t.value}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                onClick={() => update({ theme: t.value }, { silent: true })}
                                className={cn("group rounded-2xl border p-1.5 text-left transition", active ? "border-accent ring-4 ring-ring/25" : "border-line hover:border-line-strong")}
                            >
                                <div className="h-20 overflow-hidden rounded-xl ring-1 ring-line transition-transform duration-300 group-hover:scale-[1.02]">
                                    <ThemePreview mode={t.value} />
                                </div>
                                <span className="flex items-center justify-between px-1.5 pt-2 pb-1 text-sm font-medium text-fg">
                                    <span className="flex items-center gap-1.5">
                                        <t.icon className="size-4 text-fg-muted" aria-hidden />
                                        {t.label}
                                    </span>
                                    {active && (
                                        <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} className="grid size-4 place-items-center rounded-full bg-accent">
                                            <Check className="size-3 text-accent-fg" strokeWidth={3} aria-hidden />
                                        </motion.span>
                                    )}
                                </span>
                            </button>
                        );
                    })}
                </div>
                <SettingRow title={tx("Accent color")} description={tx("Used for buttons, links, highlights and focus rings.")} className="mt-2">
                    <div role="radiogroup" aria-label={tx("Accent color")} className="flex flex-wrap gap-2">
                        {ACCENTS.map((a) => {
                            const active = prefs.accent === a.id;
                            return (
                                <button
                                    key={a.id}
                                    type="button"
                                    role="radio"
                                    aria-checked={active}
                                    aria-label={a.label}
                                    title={a.label}
                                    onClick={() => update({ accent: a.id }, { silent: true })}
                                    className={cn("grid size-8 place-items-center rounded-full ring-offset-2 ring-offset-surface transition hover:scale-110", active && "ring-2 ring-fg")}
                                    style={{ background: `oklch(0.58 ${a.chroma} ${a.hue})` }}
                                >
                                    {active && <Check className="size-4 text-white" strokeWidth={3} aria-hidden />}
                                </button>
                            );
                        })}
                    </div>
                </SettingRow>
            </SettingsCard>

            <SettingsCard title={tx("Layout")} icon={PanelLeft}>
                <SettingRow title={tx("Interface density")} description={tx("Compact fits more on screen by tightening spacing.")}>
                    <Segmented
                        label={tx("Interface density")}
                        value={prefs.density}
                        onChange={(v) => update({ density: v }, { silent: true })}
                        options={[
                            { value: "comfortable", label: tx("Comfortable") },
                            { value: "compact", label: tx("Compact") },
                        ]}
                    />
                </SettingRow>
                <SettingRow title={tx("Collapsed sidebar")} description={tx("Show only icons in the sidebar on large screens.")}>
                    <Switch checked={prefs.sidebarCollapsed} onChange={(v) => update({ sidebarCollapsed: v }, { silent: true })} label={tx("Collapsed sidebar")} />
                </SettingRow>
            </SettingsCard>

            <SettingsCard title={tx("Motion")} icon={Sparkles}>
                <SettingRow title={tx("Animations")} description={tx("System follows your device's “reduce motion” setting. Reduced turns off non-essential movement.")}>
                    <Segmented
                        label={tx("Animations")}
                        value={prefs.motion}
                        onChange={(v) => update({ motion: v }, { silent: true })}
                        options={[
                            { value: "system", label: tx("System") },
                            { value: "full", label: tx("Full") },
                            { value: "reduced", label: tx("Reduced") },
                        ]}
                    />
                </SettingRow>
            </SettingsCard>
        </>
    );
}
