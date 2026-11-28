import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { CORE_NAV, NAV_SECTIONS, SETTINGS_SECTIONS } from "../config/navigation.js";
import { MODULES } from "../modules/index.js";
import { useAuth } from "../providers/AuthProvider.jsx";
import { useConfig } from "../providers/ConfigProvider.jsx";
import { tx } from "../i18n/tx.js";

/**
 * Everything navigable for the current user — core + enabled modules, filtered by
 * permissions and feature flags. Used by the sidebar, mobile drawer, user menu and ⌘K palette.
 */
export function useNavigation() {
    const { t } = useTranslation();
    const { can } = useAuth();
    const { feature, moduleEnabled } = useConfig();

    return useMemo(() => {
        const visible = (item) => (!item.permission || can(item.permission)) && (!item.permissionAny || item.permissionAny.some(can)) && (!item.feature || feature(item.feature));
        const label = (item) => (item.labelKey ? t(item.labelKey) : tx(item.label));
        const modules = MODULES.filter((m) => moduleEnabled(m.id));

        const items = [...CORE_NAV, ...modules.flatMap((m) => m.nav ?? [])].filter(visible).map((i) => ({ ...i, label: label(i) }));
        const sections = NAV_SECTIONS.map((s) => ({ ...s, label: t(s.labelKey), items: items.filter((i) => i.section === s.id) })).filter((s) => s.items.length);
        const userMenu = modules.flatMap((m) => m.userMenu ?? []).filter(visible).map((i) => ({ ...i, label: tx(i.label) }));
        const settings = SETTINGS_SECTIONS.filter(visible).map((s) => ({ ...s, label: tx(s.label), description: tx(s.description) }));
        const searchProviders = modules.map((m) => m.search).filter(Boolean);

        return { sections, items, userMenu, settings, searchProviders };
    }, [t, can, feature, moduleEnabled]);
}
