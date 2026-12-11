import { lazy } from "react";
import { Outlet } from "react-router-dom";
import { LineChart } from "lucide-react";
import { RequirePermission } from "../../features/auth/guards.jsx";

/**
 * MODULE: Finance — every amount traced to the record that moved it. Back-end: back-end/modules/finance.
 * It also hosts the customer-debt reports that used to be "Finance reports" (?tab=balances, payments,
 * credit, overdue, debtors).
 */
const FinancePage = lazy(() => import("./Pages.jsx").then((m) => ({ default: m.FinancePage })));
const MovementDetail = lazy(() => import("./Detail.jsx").then((m) => ({ default: m.MovementDetail })));

const view = (element) => <RequirePermission permission="reports:finance">{element}</RequirePermission>;

export default {
    id: "finance",
    routes: {
        app: [
            {
                path: "finance",
                element: <Outlet />,
                handle: { crumb: "Finance" },
                children: [
                    { index: true, element: view(<FinancePage />) },
                    { path: "tx/:source/:id", element: view(<MovementDetail />), handle: { crumb: "Transaction" } },
                ],
            },
        ],
    },
    nav: [{ section: "money", to: "/finance", labelKey: "nav.finance", label: "Finance", icon: LineChart, permission: "reports:finance" }],
    userMenu: [],
};
