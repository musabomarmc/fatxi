import { lazy } from "react";
import { CalendarDays, Receipt } from "lucide-react";
import { RequirePermission } from "../../features/auth/guards.jsx";

/**
 * MODULE: Expenses & the daily report (Fatxi Store). Back-end counterpart: back-end/modules/expenses.
 */
const ExpensesPage = lazy(() => import("./Expenses.jsx").then((m) => ({ default: m.ExpensesPage })));
const DailyReport = lazy(() => import("./DailyReport.jsx").then((m) => ({ default: m.DailyReport })));

const need = (permission, element) => <RequirePermission permission={permission}>{element}</RequirePermission>;

export default {
    id: "expenses",
    routes: {
        app: [
            { path: "expenses", element: need("expenses:view", <ExpensesPage />), handle: { crumb: "Expenses" } },
            { path: "daily-report", element: need("cash:view", <DailyReport />), handle: { crumb: "Daily report" } },
        ],
    },
    nav: [
        { section: "money", to: "/expenses", labelKey: "nav.expenses", label: "Expenses", icon: Receipt, permission: "expenses:view" },
        { section: "money", to: "/daily-report", labelKey: "nav.dailyReport", label: "Daily report", icon: CalendarDays, permission: "cash:view" },
    ],
    userMenu: [],
    notificationIcons: {},
};
