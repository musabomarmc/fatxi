import { isRouteErrorResponse, useNavigate, useRouteError } from "react-router-dom";
import { motion } from "motion/react";
import { ArrowLeft, Compass, Home, LockKeyhole, RefreshCw, TriangleAlert } from "lucide-react";
import { useDocumentTitle } from "../../hooks/index.js";
import { Button } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { tx } from "../../i18n/tx.js";

function SystemPage({ code, icon: Icon, title, description, actions, inline }) {
    return (
        <div className={cn("relative grid place-items-center overflow-hidden px-6 text-center", inline ? "min-h-[60vh] py-12" : "min-h-dvh")}>
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }} className="relative max-w-md">
                <div className="mx-auto mb-6 grid size-16 place-items-center rounded-2xl border border-line bg-surface shadow-card">
                    <Icon className="size-7 text-accent-ink" aria-hidden />
                </div>
                {code && <p className="text-sm font-semibold tracking-widest text-accent-ink">{code}</p>}
                <h1 className="mt-2 text-3xl font-semibold tracking-tight text-fg">{title}</h1>
                <p className="mt-3 text-fg-muted">{description}</p>
                <div className="mt-8 flex flex-wrap justify-center gap-2">{actions}</div>
            </motion.div>
        </div>
    );
}

export function NotFound({ inline }) {
    useDocumentTitle(tx("Page not found"));
    const navigate = useNavigate();
    return (
        <SystemPage
            inline={inline}
            code="404"
            icon={Compass}
            title={tx("This page wandered off")}
            description={tx("The page you're looking for doesn't exist or has moved.")}
            actions={
                <>
                    <Button variant="secondary" leftIcon={ArrowLeft} onClick={() => navigate(-1)}>
                        {tx("Go back")}
                    </Button>
                    <Button to="/" leftIcon={Home}>
                        {tx("Home")}
                    </Button>
                </>
            }
        />
    );
}

export function Forbidden({ inline }) {
    useDocumentTitle(tx("Access denied"));
    return (
        <SystemPage
            inline={inline}
            code="403"
            icon={LockKeyhole}
            title={tx("You don't have access")}
            description={tx("Your role doesn't include permission to view this page. If you think this is a mistake, ask an administrator.")}
            actions={
                <>
                    <Button to="/" leftIcon={Home}>
                        {tx("Back to home")}
                    </Button>
                </>
            }
        />
    );
}

/** Route-level error boundary. Never shows stack traces to users. */
export function RouteError() {
    const error = useRouteError();
    if (isRouteErrorResponse(error) && error.status === 404) return <NotFound />;
    const chunk = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(String(error?.message));
    if (import.meta.env.DEV) console.error(error);
    return (
        <SystemPage
            icon={TriangleAlert}
            title={chunk ? tx("A new version is available") : tx("Something went wrong")}
            description={chunk ? tx("The app was updated since you opened it. Reload to get the latest version.") : tx("An unexpected error occurred. Reloading usually fixes it; if not, please contact support.")}
            actions={
                <>
                    <Button variant="secondary" to="/" leftIcon={Home}>
                        {tx("Home")}
                    </Button>
                    <Button leftIcon={RefreshCw} onClick={() => window.location.reload()}>
                        {tx("Reload")}
                    </Button>
                </>
            }
        />
    );
}

export default NotFound;
