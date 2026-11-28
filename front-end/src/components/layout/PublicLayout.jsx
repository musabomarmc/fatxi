import { Suspense } from "react";
import { Link, Outlet } from "react-router-dom";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useConfig } from "../../providers/ConfigProvider.jsx";
import { APP } from "../../config/app.js";
import { Button } from "../ui/index.js";
import { Logo } from "./Logo.jsx";
import { LanguageSelect } from "./LanguageSelect.jsx";
import { PageFallback } from "./AppShell.jsx";
import { tx } from "../../i18n/tx.js";

/** Layout for public pages (help, legal) when the visitor isn't signed in. */
export function PublicLayout() {
    const { status } = useAuth();
    const { feature } = useConfig();
    return (
        <div className="flex min-h-dvh flex-col">
            <header className="sticky top-0 z-40 border-b border-line bg-canvas/80 backdrop-blur-xl">
                <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
                    <Logo />
                    <div className="flex items-center gap-2">
                        <LanguageSelect />
                        {status === "authenticated" ? (
                            <Button size="sm" to="/">
                                {tx("Open app")}
                            </Button>
                        ) : (
                            <>
                                <Button size="sm" variant={feature("registration") ? "ghost" : "primary"} to="/sign-in" className={feature("registration") ? "hidden sm:inline-flex" : undefined}>
                                    {tx("Sign in")}
                                </Button>
                                {feature("registration") && (
                                    <Button size="sm" to="/sign-up">
                                        {tx("Get started")}
                                    </Button>
                                )}
                            </>
                        )}
                    </div>
                </div>
            </header>
            <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
                <Suspense fallback={<PageFallback />}>
                    <Outlet />
                </Suspense>
            </main>
            <footer className="border-t border-line">
                <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-sm text-fg-subtle sm:px-6">
                    <span>
                        © {new Date().getFullYear()} {APP.legal.company}
                    </span>
                    <nav className="flex gap-5" aria-label={tx("Footer")}>
                        <Link to="/privacy-policy" className="hover:text-fg">
                            {tx("Privacy")}
                        </Link>
                        <Link to="/terms-of-use" className="hover:text-fg">
                            {tx("Terms")}
                        </Link>
                    </nav>
                </div>
            </footer>
        </div>
    );
}
