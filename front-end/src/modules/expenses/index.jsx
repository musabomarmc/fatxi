import { lazy } from "react";
import { Outlet } from "react-router-dom";
import { CalendarDays, Receipt, Vault } from "lucide-react";
import { RequirePermission } from "../../features/auth/guards.jsx";

/**
 * MODULE: Expenses & cash register (Fatxi Store). Back-end counterpart: back-end/modules/expenses.
 */
const ExpensesPage = lazy(() => import("./Expenses.jsx").then((m) => ({ default: m.ExpensesPage })));
const cash = (n) => lazy(() => import("./CashRegister.jsx").then((m) => ({ default: m[n] })));
const CashRegisterPage = cash("CashRegisterPage");
const CashSessionsPage = cash("CashSessionsPage");
const CashSessionView = cash("CashSessionView");
const DailyCashReport = cash("DailyCashReport");

const need = (permission, element) => <RequirePermission permission={permission}>{element}</RequirePermission>;

export default {
    id: "expenses",
    routes: {
        app: [
            { path: "expenses", element: need("expenses:view", <ExpensesPage />), handle: { crumb: "Expenses" } },
            {
                path: "cash",
                element: <Outlet />,
                handle: { crumb: "Cash register" },
                children: [
                    { index: true, element: need("cash:register", <CashRegisterPage />) },
                    { path: "sessions", element: need("cash:view", <CashSessionsPage />), handle: { crumb: "History" } },
                    { path: "sessions/:id", element: need("cash:view", <CashSessionView />), handle: { crumb: "Cash session" } },
                    { path: "daily", element: need("cash:view", <DailyCashReport />), handle: { crumb: "Daily cash report" } },
                ],
            },
        ],
    },
    nav: [
        { section: "money", to: "/cash", labelKey: "nav.cashRegister", label: "Cash register", icon: Vault, permission: "cash:register", end: true },
        { section: "money", to: "/expenses", labelKey: "nav.expenses", label: "Expenses", icon: Receipt, permission: "expenses:view" },
        { section: "money", to: "/cash/daily", labelKey: "nav.dailyCash", label: "Daily cash report", icon: CalendarDays, permission: "cash:view" },
    ],
    userMenu: [],
    notificationIcons: {},
};
