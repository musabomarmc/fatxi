import { Suspense, lazy } from "react";
import { Navigate, Outlet, createBrowserRouter } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { MODULES } from "./modules/index.js";
import { NotificationsProvider } from "./providers/NotificationsProvider.jsx";
import { useAuth } from "./providers/AuthProvider.jsx";
import { useConfig } from "./providers/ConfigProvider.jsx";
import { AppShell } from "./components/layout/AppShell.jsx";
import { PublicLayout } from "./components/layout/PublicLayout.jsx";
import { AuthLayout } from "./features/auth/AuthLayout.jsx";
import { RequireAuth, RequireGuest, RequirePermission, Splash } from "./features/auth/guards.jsx";
import { Forbidden, NotFound, RouteError } from "./features/system/SystemPages.jsx";

// Route-level code splitting: each page downloads only when first visited.
const SignIn = lazy(() => import("./features/auth/SignIn.jsx"));
const ChoosePassword = lazy(() => import("./features/auth/ChoosePassword.jsx"));
const SignUp = lazy(() => import("./features/auth/SignUp.jsx"));
const ForgotPassword = lazy(() => import("./features/auth/ForgotPassword.jsx"));
const VerifyEmailPage = lazy(() => import("./features/auth/EmailVerification.jsx").then((m) => ({ default: m.VerifyEmailPage })));
const AcceptInvitePage = lazy(() => import("./features/auth/EmailVerification.jsx").then((m) => ({ default: m.AcceptInvitePage })));
const Home = lazy(() => import("./features/home/Home.jsx"));
const NotificationsPage = lazy(() => import("./features/notifications/NotificationsPage.jsx"));
const Profile = lazy(() => import("./features/profile/Profile.jsx"));
const SettingsLayout = lazy(() => import("./features/settings/SettingsLayout.jsx"));
const GeneralSettings = lazy(() => import("./features/settings/GeneralSettings.jsx"));
const AppearanceSettings = lazy(() => import("./features/settings/AppearanceSettings.jsx"));
const AccountSettings = lazy(() => import("./features/settings/AccountSettings.jsx"));
const SecuritySettings = lazy(() => import("./features/settings/SecuritySettings.jsx"));
const NotificationSettings = lazy(() => import("./features/settings/NotificationSettings.jsx"));
const PrivacySettings = lazy(() => import("./features/settings/PrivacyAccessibility.jsx").then((m) => ({ default: m.PrivacySettings })));
const AccessibilitySettings = lazy(() => import("./features/settings/PrivacyAccessibility.jsx").then((m) => ({ default: m.AccessibilitySettings })));
const DataSettings = lazy(() => import("./features/settings/DataSettings.jsx"));
const AdminUsers = lazy(() => import("./features/admin/AdminPages.jsx").then((m) => ({ default: m.AdminUsers })));
const AdminAudit = lazy(() => import("./features/admin/AdminPages.jsx").then((m) => ({ default: m.AdminAudit })));
const SecurityDashboard = lazy(() => import("./features/admin/SecurityDashboard.jsx").then((m) => ({ default: m.SecurityDashboard })));
const AdminSystem = lazy(() => import("./features/admin/AdminPages.jsx").then((m) => ({ default: m.AdminSystem })));
const PrivacyPolicy = lazy(() => import("./features/legal/LegalPages.jsx").then((m) => ({ default: m.PrivacyPolicy })));
const TermsOfUse = lazy(() => import("./features/legal/LegalPages.jsx").then((m) => ({ default: m.TermsOfUse })));

/** Root: providers that need the router. Keyed by user so signing out resets notification state. */
function Root() {
    const { user } = useAuth();
    const { i18n } = useTranslation();
    return (
        <NotificationsProvider key={user?.id ?? "anonymous"}>
            {/* Re-render every screen in the new language when it changes (tx() is a plain function). */}
            <Suspense key={i18n.resolvedLanguage} fallback={<Splash />}>
                <Outlet />
            </Suspense>
        </NotificationsProvider>
    );
}

/** Public pages: inside the app shell when signed in, the public layout otherwise. */
function AdaptiveLayout() {
    const { status } = useAuth();
    const { ready } = useConfig();
    if (status === "loading" || status === "error" || !ready) return <Splash />;
    return status === "authenticated" ? <AppShell /> : <PublicLayout />;
}

/** Renders a feature- or module-gated route only when the server enabled it. */
function Gate({ feature, module, children }) {
    const { feature: has, moduleEnabled } = useConfig();
    if ((feature && !has(feature)) || (module && !moduleEnabled(module))) return <NotFound inline />;
    return children;
}

const guard = (permission, element) => <RequirePermission permission={permission}>{element}</RequirePermission>;
const moduleRoutes = (kind) =>
    MODULES.flatMap((m) =>
        (m.routes?.[kind] ?? []).map(({ permission, permissionAny, element, ...r }) => {
            const gated = <Gate module={m.id}>{element}</Gate>;
            const p = permission ?? permissionAny;
            return { ...r, element: p ? guard(p, gated) : gated };
        })
    );

export const routes = [
    {
        element: <Root />,
        errorElement: <RouteError />,
        handle: { crumb: "Dashboard" },
        children: [
            {
                element: <RequireGuest />,
                children: [
                    {
                        element: <AuthLayout />,
                        children: [
                            { path: "sign-in", element: <SignIn /> },
                            { path: "sign-up", element: <SignUp /> },
                            { path: "forgot-password", element: <ForgotPassword /> },
                        ],
                    },
                ],
            },
            {
                // Email links: reachable signed in or out (the link names its own account).
                element: <AuthLayout />,
                children: [
                    { path: "verify-email", element: <VerifyEmailPage /> },
                    { path: "accept-invite", element: <AcceptInvitePage /> },
                ],
            },
            {
                element: <AdaptiveLayout />,
                children: [
                    { path: "privacy-policy", element: <PrivacyPolicy />, handle: { crumb: "Privacy Policy" } },
                    { path: "terms-of-use", element: <TermsOfUse />, handle: { crumb: "Terms of Use" } },
                    ...moduleRoutes("public"),
                ],
            },
            {
                element: <RequireAuth />,
                children: [
                    // First sign-in with a starting password from the store: choose your own.
                    { path: "choose-password", element: <ChoosePassword /> },
                    {
                        element: <AppShell />,
                        children: [
                            { index: true, element: <Home /> },
                            {
                                path: "notifications",
                                element: (
                                    <Gate feature="notifications">
                                        <NotificationsPage />
                                    </Gate>
                                ),
                                handle: { crumb: "Notifications" },
                            },
                            { path: "profile", element: <Profile />, handle: { crumb: "Profile" } },
                            {
                                path: "settings",
                                element: <SettingsLayout />,
                                handle: { crumb: "Settings" },
                                children: [
                                    { index: true, element: <Navigate to="general" replace /> },
                                    { path: "general", element: <GeneralSettings />, handle: { crumb: "General" } },
                                    { path: "appearance", element: <AppearanceSettings />, handle: { crumb: "Appearance" } },
                                    { path: "account", element: <AccountSettings />, handle: { crumb: "Account" } },
                                    { path: "security", element: <SecuritySettings />, handle: { crumb: "Security" } },
                                    {
                                        path: "notifications",
                                        element: (
                                            <Gate feature="notifications">
                                                <NotificationSettings />
                                            </Gate>
                                        ),
                                        handle: { crumb: "Notifications" },
                                    },
                                    { path: "privacy", element: <PrivacySettings />, handle: { crumb: "Privacy" } },
                                    { path: "accessibility", element: <AccessibilitySettings />, handle: { crumb: "Accessibility" } },
                                    { path: "data", element: <DataSettings />, handle: { crumb: "Data" } },
                                    { path: "*", element: <Navigate to="general" replace /> },
                                ],
                            },
                            {
                                path: "admin",
                                handle: { crumb: "Administration" },
                                children: [
                                    { index: true, element: <Navigate to="users" replace /> },
                                    { path: "users", element: guard("users:view", <AdminUsers />), handle: { crumb: "Accounts" } },
                                    { path: "audit", element: guard("audit:view", <AdminAudit />), handle: { crumb: "Audit log" } },
                                    { path: "security", element: guard("audit:view", <SecurityDashboard />), handle: { crumb: "Security" } },
                                    { path: "system", element: guard("system:view", <AdminSystem />), handle: { crumb: "System" } },
                                ],
                            },
                            ...moduleRoutes("app"),
                            { path: "unauthorized", element: <Forbidden inline /> },
                            { path: "*", element: <NotFound inline /> },
                        ],
                    },
                ],
            },
        ],
    },
];

export const createRouter = () => createBrowserRouter(routes);
