import products from "./products/index.jsx";
import expenses from "./expenses/index.jsx";
import safekeeping from "./safekeeping/index.jsx";
import purchases from "./purchases/index.jsx";
import reports from "./reports/index.jsx";
import sales from "./sales/index.jsx";
import support from "./support/index.jsx";
import partnerships from "./partnerships/index.jsx";
import finance from "./finance/index.jsx";

/**
 * Optional front-end modules. Each module is a folder exporting a definition:
 *
 *   {
 *     id: "orders",                      // must match the back-end module id (MODULES in .env)
 *     routes: {
 *       app:    [{ path: "orders", element: <Orders />, handle: { crumb: "Orders" } }], // inside the signed-in shell
 *       public: [{ path: "track", element: <Track /> }],                                // signed-out or signed-in
 *     },
 *     nav: [{ section: "main" | "admin", to, label, icon, permission? }],
 *     userMenu: [{ to, label, icon }],
 *     notificationIcons: { orders: Package },           // icon per notification category the module registers
 *     search: async (query) => [{ id, label, hint?, icon, to }],   // command palette provider
 *   }
 *
 * Register it in MODULES below. A module that the server hasn't enabled is hidden from
 * navigation and search, and its routes render "not found".
 */
export const MODULES = [products, sales, purchases, expenses, safekeeping, partnerships, finance, reports, support];
