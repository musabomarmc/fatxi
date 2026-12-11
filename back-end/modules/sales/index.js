import mongoose from "mongoose";
import { env } from "../../config/env.js";
import { registerPermissionGroups } from "../products/permissions.js";
import { Customer, CustomerActivity, CustomerNote, LedgerEntry, Payment, Sale, SaleReturn, SalesSettings } from "./models.js";
import { SALES_ADMIN_ONLY, SALES_GRANTABLE, SALES_PERMISSION_GROUPS } from "./permissions.js";
import { customersRouter, financeRouter, myRouter, ordersRouter, paymentsRouter, portalRouter, salesRouter } from "./routes.js";
import { startReminderScheduler } from "./services/agreements.service.js";
import { startPendingExpiryScheduler } from "./services/pendingExpiry.service.js";
import { startOrderExpiryScheduler } from "./services/orders.service.js";
import { OrderRequest, PaymentAgreement } from "./models.js";

/**
 * MODULE: Sales & Customers (Fatxi Store) — selling, customer records (no logins), customer debts,
 * payments/receipts, store credit and financial reports. Uses the Products module's stock engine,
 * so enable both: MODULES=products,sales
 */
if (!env.modules.includes("products")) {
    throw new Error('The "sales" module needs the "products" module. Set MODULES=products,sales');
}

registerPermissionGroups(SALES_PERMISSION_GROUPS);

// Reminders for promised payments (hourly). Never in tests — they call runAgreementReminders directly.
if (!env.isTest) startReminderScheduler();
// Pending invoices not completed within 7 days are deleted (hourly). Tests call deleteExpiredPendingSales directly.
if (!env.isTest) startPendingExpiryScheduler();
// Order requests nobody answers within 7 days are rejected and reported to the admins (hourly).
if (!env.isTest) startOrderExpiryScheduler();

if (mongoose.connection.db) {
    await Promise.all([Customer, Sale, Payment, LedgerEntry, SaleReturn, SalesSettings, CustomerNote, CustomerActivity, PaymentAgreement, OrderRequest].map((m) => m.init()));
}

export default {
    id: "sales",
    routes: [
        { path: "/customers", router: customersRouter },
        { path: "/sales", router: salesRouter },
        { path: "/payments", router: paymentsRouter },
        { path: "/finance", router: financeRouter },
        { path: "/my", router: myRouter }, // a signed-in customer's own account
        { path: "/orders", router: ordersRouter }, // customers' order requests (staff)
        { path: "/customer-permissions", router: portalRouter },
    ],
    permissions: { admin: [...SALES_GRANTABLE, ...SALES_ADMIN_ONLY] },
    notificationCategories: [
        {
            id: "orders",
            label: "Order requests",
            description: "Staff: a customer sent an order request. Customers: your request was accepted or not",
            defaults: { inApp: true, email: false, push: true },
        },
        {
            id: "payment-reminders",
            label: "Payment reminders",
            description: "Customers' promised payments: a few days before, on the day, and every day while overdue",
            defaults: { inApp: true, email: false, push: true },
        },
    ],
    auditActions: {
        "customers.create": "Customer created",
        "customers.update": "Customer details changed",
        "customers.discount.update": "Customer discount changed",
        "customers.archive": "Customer archived",
        "customers.restore": "Customer restored",
        "sales.create": "Sale recorded",
        "sales.create.pending": "Pending sale saved",
        "sales.complete": "Pending sale completed",
        "sales.cancel.pending": "Pending sale cancelled",
        "sales.edit": "Sale edited",
        "sales.items.taken-all": "Customer collected all products",
        "sales.items.untaken-all": "All collection ticks removed",
        "wallet.deposit": "Money added to Customer Wallet",
        "wallet.pay": "Customer Wallet used to pay invoices",
        "wallet.refund": "Customer Wallet refunded",
        "wallet.adjust": "Customer Wallet adjusted",
        "sales.settings.update": "Sales settings changed",
        "payments.receive": "Customer payment received",
        "payments.reverse": "Customer payment reversed",
        "sales.return": "Goods returned",
        "sales.cancel": "Sale cancelled",
        "customers.login.enable": "Customer sign-in turned on",
        "customers.login.disable": "Customer sign-in turned off",
        "customers.rules.update": "Customer account status / credit rules changed",
        "sales.dueDate.update": "Debt due date changed",
        "customers.agreement.set": "Payment agreement set",
        "customers.agreement.cancel": "Payment agreement removed",
        "customers.portal.store": "Customer permissions changed (all customers)",
        "customers.portal.customer": "Customer permissions changed (one customer)",
        "orders.create": "Order request sent by a customer",
        "orders.cancel": "Order request cancelled by the customer",
        "orders.approve": "Order request approved",
        "orders.reject": "Order request rejected",
    },
    hooks: {},
};
