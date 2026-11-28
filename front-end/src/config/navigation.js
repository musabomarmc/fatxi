import { Accessibility, Activity, Bell, Database, FileClock, Globe2, LayoutDashboard, LockKeyhole, Palette, ShieldCheck, ShieldHalf, UserCog, Users } from "lucide-react";
import { translated } from "../i18n/tx.js";

/**
 * Core navigation. Modules add their own items (modules/<id>/index.jsx → nav), and
 * useNavigation() merges everything and filters by permission, feature flag and enabled module.
 *   permission: hide unless the user has it (the server enforces it regardless)
 *   feature:    hide unless the server enabled that feature (GET /api/config)
 */
export const NAV_SECTIONS = [
    { id: "main", labelKey: "nav.main" },
    { id: "sales", labelKey: "nav.sales" },
    { id: "purchasing", labelKey: "nav.purchasing" },
    { id: "money", labelKey: "nav.money" },
    { id: "inventory", labelKey: "nav.inventory" },
    { id: "admin", labelKey: "nav.admin" },
];

export const CORE_NAV = [
    { section: "main", to: "/", labelKey: "nav.home", icon: LayoutDashboard, end: true },
    { section: "admin", to: "/admin/users", labelKey: "nav.users", icon: Users, permission: "users:view" },
    { section: "admin", to: "/admin/security", labelKey: "nav.security", icon: ShieldHalf, permission: "audit:view" },
    { section: "admin", to: "/admin/audit", labelKey: "nav.audit", icon: FileClock, permission: "audit:view" },
    { section: "admin", to: "/admin/system", labelKey: "nav.system", icon: Activity, permission: "system:view" },
];

export const SETTINGS_SECTIONS = translated([
    { to: "/settings/general", label: "General", description: "Language, time zone and formats", icon: Globe2 },
    { to: "/settings/appearance", label: "Appearance", description: "Theme, accent color, density and motion", icon: Palette },
    { to: "/settings/account", label: "Account", description: "Email, password and account deletion", icon: UserCog },
    { to: "/settings/security", label: "Security", description: "Two-factor, sessions and sign-in history", icon: ShieldCheck },
    { to: "/settings/notifications", label: "Notifications", description: "Channels, categories, sound and quiet hours", icon: Bell, feature: "notifications" },
    { to: "/settings/privacy", label: "Privacy", description: "Profile visibility and activity status", icon: LockKeyhole },
    { to: "/settings/accessibility", label: "Accessibility", description: "Text size, contrast and links", icon: Accessibility },
    { to: "/settings/data", label: "Data", description: "Export your data and advanced options", icon: Database },
], ["label", "description"]);
