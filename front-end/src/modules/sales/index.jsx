import { lazy } from "react";
import { Outlet } from "react-router-dom";
import { ClipboardList, FileText, KeyRound, LineChart, ShoppingCart, Store, UserRound, Users } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { RequirePermission } from "../../features/auth/guards.jsx";

/**
 * MODULE: Sales & Customers (Fatxi Store). Back-end counterpart: back-end/modules/sales.
 * Customers are business records (no logins). Every page is also protected on the server.
 */
const NewSale = lazy(() => import("./NewSale.jsx"));
const EditInvoice = lazy(() => import("./EditInvoice.jsx"));
const OrdersPage = lazy(() => import("./Orders.jsx"));
const CustomerPortalPage = lazy(() => import("./CustomerPortal.jsx"));
const shop = (n) => lazy(() => import("./Shop.jsx").then((m) => ({ default: m[n] })));
const ShopPage = shop("ShopPage");
const MyOrdersPage = shop("MyOrdersPage");
const FinanceReports = lazy(() => import("./Reports.jsx"));
const cust = (n) => lazy(() => import("./Customers.jsx").then((m) => ({ default: m[n] })));
const doc = (n) => lazy(() => import("./Documents.jsx").then((m) => ({ default: m[n] })));
const CustomersDashboard = cust("CustomersDashboard");
const CustomerProfile = cust("CustomerProfile");
const InvoiceView = doc("InvoiceView");
const ReceiptView = doc("ReceiptView");
const StatementPage = doc("StatementPage");
const SalesList = doc("SalesList");
const my = (n) => lazy(() => import("./MyAccount.jsx").then((m) => ({ default: m[n] })));
const MyInvoice = my("MyInvoice");
const MyStatement = my("MyStatement");

const need = (permission, element) => <RequirePermission permission={permission}>{element}</RequirePermission>;

export default {
    id: "sales",
    routes: {
        app: [
            {
                path: "sales",
                element: <Outlet />,
                handle: { crumb: "Sales" },
                children: [
                    { index: true, element: need("sales:view", <SalesList />) },
                    { path: "new", element: <NewSale />, handle: { crumb: "New sale" } },
                    { path: ":id", element: <InvoiceView />, handle: { crumb: "Invoice" } },
                    { path: ":id/edit", element: <EditInvoice />, handle: { crumb: "Edit invoice" } },
                ],
            },
            {
                path: "customers",
                element: <Outlet />,
                permission: "customers:view",
                handle: { crumb: "Customers" },
                children: [
                    { index: true, element: <CustomersDashboard /> },
                    { path: ":id", element: <CustomerProfile />, handle: { crumb: "Customer" } },
                    { path: ":id/statement", element: need("customers:debts", <StatementPage />), handle: { crumb: "Statement" } },
                ],
            },
            {
                path: "payments",
                element: <Outlet />,
                handle: { crumb: "Payments" },
                children: [
                    { path: ":id", element: <ReceiptView />, handle: { crumb: "Receipt" } },
                ],
            },
            { path: "finance", element: <FinanceReports />, permission: "reports:finance", handle: { crumb: "Finance reports" } },
            { path: "orders", element: <OrdersPage />, permissionAny: ["sales:sell", "sales:view"], handle: { crumb: "Order requests" } },
            { path: "customer-permissions", element: <CustomerPortalPage />, permission: "customers:portal", handle: { crumb: "Customer permissions" } },
            // A signed-in customer's own invoices and statement (the server only returns their own).
            {
                path: "my",
                element: <Outlet />,
                handle: { crumb: "My account" },
                children: [
                    { path: "invoices/:id", element: <MyInvoice />, handle: { crumb: "Invoice" } },
                    { path: "statement", element: <MyStatement />, handle: { crumb: "Statement" } },
                    { path: "shop", element: need("portal:products", <ShopPage />), handle: { crumb: "Shop" } },
                    { path: "orders", element: need("portal:orders", <MyOrdersPage />), handle: { crumb: "My orders" } },
                ],
            },
        ],
    },
    nav: [
        { section: "sales", to: "/sales/new", labelKey: "nav.newSale", label: "New sale", icon: ShoppingCart, permission: "sales:sell" },
        { section: "sales", to: "/customers", labelKey: "nav.customers", label: "Customers", icon: Users, permission: "customers:view" },
        { section: "sales", to: "/sales", labelKey: "nav.salesList", label: "Sales", icon: FileText, permission: "sales:view", end: true },
        { section: "sales", to: "/orders", label: "Order requests", icon: ClipboardList, permission: "sales:sell" },
        { section: "sales", to: "/finance", labelKey: "nav.finance", label: "Finance reports", icon: LineChart, permission: "reports:finance" },
        { section: "admin", to: "/customer-permissions", label: "Customer permissions", icon: KeyRound, permission: "customers:portal" },
        // Signed-in customers (only when the store allows it).
        { section: "main", to: "/my/shop", label: "Shop", icon: Store, permission: "portal:products" },
        { section: "main", to: "/my/orders", label: "My orders", icon: ClipboardList, permission: "portal:orders" },
    ],
    userMenu: [],
    notificationIcons: {},
    /** ⌘K: customers by name or phone. */
    search: async (query) => {
        const q = query.trim();
        if (q.length < 2) return [];
        try {
            const res = await api.get(`/customers${qs({ search: q, limit: 5 })}`, { silent: true });
            return res.items.map((c) => ({ id: `customer:${c.id}`, group: "Customers", label: c.name, hint: c.phone, icon: UserRound, to: `/customers/${c.id}` }));
        } catch {
            return [];
        }
    },
};
