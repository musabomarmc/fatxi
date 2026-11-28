import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Bell, ChevronDown, LogOut, Settings, ShieldCheck, UserRound } from "lucide-react";
import { useNavigation } from "../../hooks/useNavigation.js";
import { useConfig } from "../../providers/ConfigProvider.jsx";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Avatar, Badge, Menu, MenuItem, MenuSeparator } from "../ui/index.js";
import { tx } from "../../i18n/tx.js";

export function UserMenu() {
    const { user, logout } = useAuth();
    const { t } = useTranslation();
    const navigate = useNavigate();
    const toast = useToast();
    const { userMenu } = useNavigation();
    const { feature } = useConfig();
    if (!user) return null;

    const signOut = async () => {
        await logout();
        toast.success(tx("Signed out"), tx("See you soon."));
        navigate("/sign-in", { replace: true });
    };

    return (
        <Menu
            width="w-72"
            trigger={(props) => (
                <button
                    type="button"
                    {...props}
                    aria-label={tx("Account menu for {{v0}}", { v0: user.fullName })}
                    className="flex items-center gap-2 rounded-full p-0.5 pr-1.5 transition hover:bg-surface-2 sm:pr-2"
                >
                    <Avatar src={user.avatarUrl} name={user.fullName} size="sm" />
                    <span className="hidden max-w-32 truncate text-sm font-medium text-fg md:block">{user.firstName}</span>
                    <ChevronDown className="hidden size-3.5 text-fg-subtle md:block" aria-hidden />
                </button>
            )}
        >
            <div className="flex items-center gap-3 px-2.5 pt-1.5 pb-3">
                <Avatar src={user.avatarUrl} name={user.fullName} size="md" />
                <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-fg">{user.fullName}</p>
                    <p className="truncate text-xs text-fg-muted">{user.email}</p>
                    <Badge tone="accent" className="mt-1">
                        {{ super_admin: "Super admin", admin: "Admin", employee: "Employee", customer: "Customer" }[user.role] ?? user.role}
                    </Badge>
                </div>
            </div>
            <MenuSeparator />
            <MenuItem icon={UserRound} to="/profile">
                {t("account.myProfile")}
            </MenuItem>
            <MenuItem icon={Settings} to="/settings/account">
                {t("account.accountSettings")}
            </MenuItem>
            <MenuItem icon={ShieldCheck} to="/settings/security">
                {t("account.security")}
            </MenuItem>
            {feature("notifications") && (
                <MenuItem icon={Bell} to="/settings/notifications">
                    {t("account.notifications")}
                </MenuItem>
            )}
            {userMenu.map((item) => (
                <MenuItem key={item.to} icon={item.icon} to={item.to}>
                    {item.label}
                </MenuItem>
            ))}
            <MenuSeparator />
            <MenuItem icon={LogOut} tone="danger" onSelect={signOut}>
                {t("account.signOut")}
            </MenuItem>
        </Menu>
    );
}
