import { lazy } from "react";
import { Outlet } from "react-router-dom";
import { Handshake, PiggyBank } from "lucide-react";
import { RequirePermission } from "../../features/auth/guards.jsx";

/**
 * MODULE: Partners & monthly profit distribution. Back-end counterpart: back-end/modules/partnerships.
 */
const page = (n) => lazy(() => import("./Pages.jsx").then((m) => ({ default: m[n] })));
const PartnershipHome = page("PartnershipHome");
const PartnersPage = page("PartnersPage");
const PartnerStatement = page("PartnerStatement");
const PartnershipSettingsPage = page("PartnershipSettingsPage");
const MonthlyProfitPage = page("MonthlyProfitPage");
const DistributionsPage = page("DistributionsPage");
const DistributionDetail = page("DistributionDetail");
const PaymentsPage = page("PaymentsPage");
const PaymentReceipt = page("PaymentReceipt");
const ReportsPage = page("ReportsPage");
const MyPartnerPage = page("MyPartnerPage");

const need = (permission, element) => <RequirePermission permission={permission}>{element}</RequirePermission>;
const view = (element) => need("partners:view", element);

export default {
    id: "partnerships",
    routes: {
        app: [
            {
                path: "partnerships",
                element: <Outlet />,
                handle: { crumb: "Partners & profit" },
                children: [
                    { index: true, element: view(<PartnershipHome />) },
                    // A signed-in partner's own page (role "partner"; the owner sees his too).
                    { path: "me", element: need("partner:self", <MyPartnerPage />), handle: { crumb: "My profit" } },
                    { path: "partners", element: view(<PartnersPage />), handle: { crumb: "Partners" } },
                    { path: "partners/:id", element: view(<PartnerStatement />), handle: { crumb: "Partner statement" } },
                    { path: "settings", element: need("partners:manage", <PartnershipSettingsPage />), handle: { crumb: "Settings" } },
                    { path: "profit", element: view(<MonthlyProfitPage />), handle: { crumb: "Monthly profit" } },
                    { path: "distributions", element: view(<DistributionsPage />), handle: { crumb: "Profit distribution" } },
                    { path: "distributions/:id", element: view(<DistributionDetail />), handle: { crumb: "Statement" } },
                    { path: "payments", element: view(<PaymentsPage />), handle: { crumb: "Partner payments" } },
                    { path: "payments/:id", element: view(<PaymentReceipt />), handle: { crumb: "Receipt" } },
                    { path: "reports", element: view(<ReportsPage />), handle: { crumb: "Reports" } },
                ],
            },
        ],
    },
    nav: [
        { section: "money", to: "/partnerships", labelKey: "nav.partnerships", label: "Partners & profit", icon: Handshake, permission: "partners:view" },
        { section: "main", to: "/partnerships/me", label: "My profit", icon: PiggyBank, permission: "partner:self" },
    ],
    userMenu: [],
    notificationIcons: { partnerships: Handshake },
};
