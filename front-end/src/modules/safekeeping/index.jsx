import { lazy } from "react";
import { Outlet } from "react-router-dom";
import { Landmark } from "lucide-react";
import { RequirePermission } from "../../features/auth/guards.jsx";

/**
 * MODULE: . Back-end counterpart: back-end/modules/safekeeping.
 */
const page = (n) => lazy(() => import("./Pages.jsx").then((m) => ({ default: m[n] })));
const SafekeepingHome = page("SafekeepingHome");
const OwnerProfile = page("OwnerProfile");
const SafekeepingReport = page("SafekeepingReport");

const need = (permission, element) => <RequirePermission permission={permission}>{element}</RequirePermission>;

export default {
    id: "safekeeping",
    routes: {
        app: [
            {
                path: "safekeeping",
                element: <Outlet />,
                handle: { crumb: "Safekeeping funds" },
                children: [
                    { index: true, element: need("safekeeping:view", <SafekeepingHome />) },
                    { path: "owners/:id", element: need("safekeeping:view", <OwnerProfile />), handle: { crumb: "Owner" } },
                    { path: "report", element: need("safekeeping:view", <SafekeepingReport />), handle: { crumb: "Reports" } },
                ],
            },
        ],
    },
    nav: [{ section: "money", to: "/safekeeping", labelKey: "nav.safekeeping", label: "Safekeeping (Amaanada)", icon: Landmark, permission: "safekeeping:view" }],
    userMenu: [],
    notificationIcons: {},
};
