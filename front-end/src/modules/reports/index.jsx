import { lazy } from "react";
import { TrendingUp } from "lucide-react";

/** MODULE: Profit & business reports (Fatxi Store). Back-end counterpart: back-end/modules/reports. */
const BusinessReports = lazy(() => import("./Reports.jsx"));

export default {
    id: "reports",
    routes: {
        app: [{ path: "reports", element: <BusinessReports />, permissionAny: ["reports:profit", "reports:stock"], handle: { crumb: "Business reports" } }],
    },
    nav: [{ section: "money", to: "/reports", labelKey: "nav.businessReports", label: "Profit & reports", icon: TrendingUp, permissionAny: ["reports:profit", "reports:stock"] }],
    userMenu: [],
    notificationIcons: {},
};
