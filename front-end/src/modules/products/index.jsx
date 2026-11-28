import { lazy } from "react";
import { Navigate, Outlet } from "react-router-dom";
import { AlertTriangle, Trash2, Boxes, CalendarClock, FileClock, History, Layers, LayoutGrid, Package, Settings2, ShieldCheck } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { RequirePermission } from "../../features/auth/guards.jsx";

/**
 * MODULE: Products & Inventory (Fatxi Store). Back-end counterpart: back-end/modules/products.
 * Every page is also protected on the server; the permissions here only decide what's shown.
 */
const Dashboard = lazy(() => import("./Dashboard.jsx"));
const ProductsList = lazy(() => import("./ProductsList.jsx"));
const RecycleBin = lazy(() => import("./RecycleBin.jsx"));
const ProductDetails = lazy(() => import("./ProductDetails.jsx"));
const ProductForm = lazy(() => import("./ProductForm.jsx"));
const StockPage = lazy(() => import("./StockPage.jsx"));
const inv = (name) => lazy(() => import("./InventoryPages.jsx").then((m) => ({ default: m[name] })));
const staff = (name) => lazy(() => import("./StaffPages.jsx").then((m) => ({ default: m[name] })));
const BatchesPage = inv("BatchesPage");
const MovementsPage = inv("MovementsPage");
const LowStockPage = inv("LowStockPage");
const ExpiringPage = inv("ExpiringPage");
const StaffPermissionsPage = staff("StaffPermissionsPage");
const StaffActivityPage = staff("StaffActivityPage");
const ProductSettingsPage = staff("ProductSettingsPage");

/** Whoever may delete, restore or (super admin) permanently delete products — or manage categories — sees the Recycle Bin. */
const BIN = ["products:delete", "products:restore", "products:purge", "categories:manage"];
const need = (permission, element) => <RequirePermission permission={permission}>{element}</RequirePermission>;

export default {
    id: "products",
    routes: {
        app: [
            {
                path: "products",
                element: <Outlet />,
                permission: "products:view",
                handle: { crumb: "Products" },
                children: [
                    { index: true, element: <Dashboard /> },
                    { path: "list", element: <ProductsList />, handle: { crumb: "All products" } },
                    { path: "recycle-bin", element: need(BIN, <RecycleBin />), handle: { crumb: "Recycle Bin" } },
                    { path: "archived", element: <Navigate to="/products/recycle-bin" replace /> },
                    { path: "new", element: need("products:create", <ProductForm mode="create" />), handle: { crumb: "New product" } },
                    { path: "settings", element: <ProductSettingsPage />, handle: { crumb: "Settings" } },
                    {
                        path: ":id",
                        handle: { crumb: "Product" },
                        children: [
                            { index: true, element: <ProductDetails /> },
                            { path: "edit", element: <ProductForm mode="edit" />, handle: { crumb: "Edit" } },
                            { path: "stock", element: <StockPage />, handle: { crumb: "Stock" } },
                        ],
                    },
                ],
            },
            {
                path: "inventory",
                element: <Outlet />,
                permission: "products:view",
                handle: { crumb: "Inventory" },
                children: [
                    { path: "batches", element: need("inventory:view-batches", <BatchesPage />), handle: { crumb: "Batches" } },
                    { path: "movements", element: need("inventory:view-movements", <MovementsPage />), handle: { crumb: "Movements" } },
                    { path: "low-stock", element: need("inventory:view-stock", <LowStockPage />), handle: { crumb: "Stock alerts" } },
                    { path: "expiring", element: need("inventory:view-batches", <ExpiringPage />), handle: { crumb: "Expiring" } },
                ],
            },
            { path: "staff", element: <StaffPermissionsPage />, permission: "staff:manage", handle: { crumb: "Employees & permissions" } },
            { path: "staff/activity", element: <StaffActivityPage />, permission: "staff:activity", handle: { crumb: "Employee activity" } },
        ],
    },
    nav: [
        { section: "inventory", to: "/products", label: "Products overview", icon: LayoutGrid, permission: "products:view", end: true },
        { section: "inventory", to: "/products/list", label: "Products", icon: Package, permission: "products:view" },
        { section: "inventory", to: "/inventory/low-stock", label: "Stock alerts", icon: AlertTriangle, permission: "inventory:view-stock" },
        { section: "inventory", to: "/inventory/expiring", label: "Expiring stock", icon: CalendarClock, permission: "inventory:view-batches" },
        { section: "inventory", to: "/inventory/batches", label: "Batches", icon: Layers, permission: "inventory:view-batches" },
        { section: "inventory", to: "/inventory/movements", label: "Stock movements", icon: History, permission: "inventory:view-movements" },
        { section: "inventory", to: "/products/recycle-bin", label: "Recycle Bin", icon: Trash2, permission: "products:view", permissionAny: BIN },
        { section: "admin", to: "/staff", label: "Employees & permissions", icon: ShieldCheck, permission: "staff:manage", end: true },
        { section: "admin", to: "/staff/activity", label: "Employee activity", icon: FileClock, permission: "staff:activity" },
        { section: "admin", to: "/products/settings", label: "Product settings", icon: Settings2, permission: "products:settings" },
    ],
    userMenu: [],
    notificationIcons: {},
    /** ⌘K: products by name, keyword or barcode. */
    search: async (query) => {
        const q = query.trim();
        if (q.length < 2) return [];
        try {
            const res = await api.get(`/products${qs({ search: q, limit: 5 })}`, { silent: true });
            return res.items.map((p) => ({ id: `product:${p.id}`, group: "Products", label: p.productName, hint: p.category?.name, icon: Boxes, to: `/products/${p.id}` }));
        } catch {
            return [];
        }
    },
};
