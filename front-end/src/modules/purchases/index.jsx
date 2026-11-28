import { lazy } from "react";
import { Outlet } from "react-router-dom";
import { ClipboardList, ShoppingBag, Truck } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { RequirePermission } from "../../features/auth/guards.jsx";

/**
 * MODULE: Suppliers & purchases (Fatxi Store). Back-end counterpart: back-end/modules/purchases.
 * Purchases receive stock (cost, expiry, supplier) and track what the store owes each supplier.
 */
const NewPurchase = lazy(() => import("./NewPurchase.jsx"));
const sup = (n) => lazy(() => import("./Suppliers.jsx").then((m) => ({ default: m[n] })));
const doc = (n) => lazy(() => import("./Documents.jsx").then((m) => ({ default: m[n] })));
const SuppliersDashboard = sup("SuppliersDashboard");
const SupplierProfile = sup("SupplierProfile");
const PurchaseView = doc("PurchaseView");
const SupplierPaymentView = doc("SupplierPaymentView");
const SupplierStatementPage = doc("SupplierStatementPage");
const PurchasesList = doc("PurchasesList");

const need = (permission, element) => <RequirePermission permission={permission}>{element}</RequirePermission>;

export default {
    id: "purchases",
    routes: {
        app: [
            {
                path: "purchases",
                element: <Outlet />,
                handle: { crumb: "Purchases" },
                children: [
                    { index: true, element: need("purchases:view", <PurchasesList />) },
                    { path: "new", element: need("purchases:create", <NewPurchase />), handle: { crumb: "New purchase" } },
                    { path: ":id", element: <PurchaseView />, handle: { crumb: "Purchase" } },
                ],
            },
            {
                path: "suppliers",
                element: <Outlet />,
                permission: "suppliers:view",
                handle: { crumb: "Suppliers" },
                children: [
                    { index: true, element: <SuppliersDashboard /> },
                    { path: ":id", element: <SupplierProfile />, handle: { crumb: "Supplier" } },
                    { path: ":id/statement", element: need("suppliers:debts", <SupplierStatementPage />), handle: { crumb: "Statement" } },
                ],
            },
            {
                path: "supplier-payments",
                element: <Outlet />,
                handle: { crumb: "Supplier payments" },
                children: [
                    { path: ":id", element: <SupplierPaymentView />, handle: { crumb: "Payment" } },
                ],
            },
        ],
    },
    nav: [
        { section: "purchasing", to: "/purchases/new", labelKey: "nav.newPurchase", label: "New purchase", icon: ShoppingBag, permission: "purchases:create" },
        { section: "purchasing", to: "/suppliers", labelKey: "nav.suppliers", label: "Suppliers", icon: Truck, permission: "suppliers:view" },
        { section: "purchasing", to: "/purchases", labelKey: "nav.purchasesList", label: "Purchases", icon: ClipboardList, permission: "purchases:view", end: true },
    ],
    userMenu: [],
    notificationIcons: {},
    /** ⌘K: suppliers by name or phone. */
    search: async (query) => {
        const q = query.trim();
        if (q.length < 2) return [];
        try {
            const res = await api.get(`/suppliers${qs({ search: q, limit: 5 })}`, { silent: true });
            return res.items.map((s) => ({ id: `supplier:${s.id}`, group: "Suppliers", label: s.name, hint: s.phone, icon: Truck, to: `/suppliers/${s.id}` }));
        } catch {
            return [];
        }
    },
};
