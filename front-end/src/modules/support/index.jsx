import { lazy } from "react";
import { HelpCircle, Inbox, LifeBuoy } from "lucide-react";
import { FAQ } from "./helpContent.js";

/**
 * OPTIONAL MODULE: Support — Help Center (FAQ + contact form) and an inbox for staff.
 * Back-end counterpart: back-end/modules/support. Remove both folders (and the entry in
 * modules/index.js) to drop it; nothing in the core depends on it.
 */
const HelpCenter = lazy(() => import("./HelpCenter.jsx"));
const SupportInbox = lazy(() => import("./SupportInbox.jsx"));

export default {
    id: "support",
    routes: {
        public: [{ path: "help", element: <HelpCenter />, handle: { crumb: "Help & Support" } }],
        app: [{ path: "support/inbox", element: <SupportInbox />, handle: { crumb: "Support inbox" }, permission: "support:view" }],
    },
    nav: [
        { section: "main", to: "/help", label: "Help & Support", icon: LifeBuoy },
        { section: "admin", to: "/support/inbox", label: "Support inbox", icon: Inbox, permission: "support:view" },
    ],
    userMenu: [{ to: "/help", label: "Help & support", icon: LifeBuoy }],
    notificationIcons: { support: LifeBuoy },
    /** Command-palette provider: search the FAQ. */
    search: async (query) => {
        const q = query.trim().toLowerCase();
        if (q.length < 2) return [];
        return FAQ.filter((f) => `${f.q} ${f.a}`.toLowerCase().includes(q))
            .slice(0, 5)
            .map((f) => ({ id: `faq:${f.q}`, group: "Help articles", label: f.q, icon: HelpCircle, to: `/help?q=${encodeURIComponent(q)}` }));
    },
};
