import { useTranslation } from "react-i18next";
import { Check, Languages } from "lucide-react";
import { LANGUAGES } from "../../i18n/index.js";
import { usePreferences } from "../../providers/PreferencesProvider.jsx";
import { Menu, MenuItem } from "../ui/index.js";

/** Compact language switcher (saved to the account when signed in). */
export function LanguageSelect() {
    const { i18n, t } = useTranslation();
    const { update } = usePreferences();
    const current = LANGUAGES.find((l) => l.code === i18n.resolvedLanguage) ?? LANGUAGES[0];
    return (
        <Menu
            width="w-44"
            trigger={(props) => (
                <button {...props} type="button" className="flex h-9 items-center gap-2 rounded-xl px-3 text-sm text-fg-muted transition hover:bg-surface-2 hover:text-fg" aria-label={`${t("common.language")}: ${current.label}`}>
                    <Languages className="size-4" aria-hidden />
                    {current.label}
                </button>
            )}
        >
            {LANGUAGES.map((l) => (
                <MenuItem key={l.code} icon={l.code === current.code ? Check : undefined} onSelect={() => update({ language: l.code }, { silent: true })}>
                    {l.label}
                </MenuItem>
            ))}
        </Menu>
    );
}
