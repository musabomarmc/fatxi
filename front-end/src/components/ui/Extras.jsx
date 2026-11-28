import { Component, useId } from "react";
import { Link, useMatches } from "react-router-dom";
import { AlertTriangle, ChevronRight, RefreshCw, Search, X } from "lucide-react";
import { cn } from "../../lib/utils.js";
import { Button } from "./Button.jsx";
import { Input } from "./Field.jsx";
import { tx } from "../../i18n/tx.js";

/** Radio group with optional descriptions (native radios: full keyboard + screen-reader support). */
export function RadioGroup({ label, options, value, onChange, name, className, columns = 1 }) {
    const auto = useId();
    const group = name || auto;
    return (
        <fieldset className={className}>
            {label && <legend className="mb-2 text-sm font-medium text-fg">{label}</legend>}
            <div className={cn("grid gap-2", columns === 2 && "sm:grid-cols-2", columns === 3 && "sm:grid-cols-3")}>
                {options.map((o) => {
                    const id = `${group}-${o.value}`;
                    const checked = value === o.value;
                    return (
                        <label
                            key={o.value}
                            htmlFor={id}
                            className={cn(
                                "flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors",
                                checked ? "border-accent bg-accent-soft/40" : "border-line hover:border-line-strong",
                                o.disabled && "cursor-not-allowed opacity-50"
                            )}
                        >
                            <input
                                id={id}
                                type="radio"
                                name={group}
                                value={o.value}
                                checked={checked}
                                disabled={o.disabled}
                                onChange={() => onChange(o.value)}
                                className="mt-0.5 size-4 shrink-0 cursor-pointer accent-[var(--accent)]"
                            />
                            <span className="text-sm">
                                <span className="block font-medium text-fg">{o.label}</span>
                                {o.description && <span className="block text-fg-muted">{o.description}</span>}
                            </span>
                        </label>
                    );
                })}
            </div>
        </fieldset>
    );
}

/** Search field with a clear button. Pair with useDebounce for remote search. */
export function SearchInput({ value, onChange, placeholder = tx("Search…"), label = tx("Search"), className, ...props }) {
    return (
        <div className={className}>
            <Input
                type="search"
                leftIcon={Search}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                placeholder={placeholder}
                aria-label={label}
                className="[&::-webkit-search-cancel-button]:hidden"
                right={
                    value ? (
                        <button type="button" onClick={() => onChange("")} className="rounded-lg p-2 text-fg-subtle hover:bg-surface-2 hover:text-fg" aria-label={tx("Clear search")}>
                            <X className="size-4" />
                        </button>
                    ) : null
                }
                {...props}
            />
        </div>
    );
}

/** Groups Collapsible items into an accordion. */
export const Accordion = ({ children, className }) => <div className={cn("divide-y divide-line", className)}>{children}</div>;

/**
 * Catches render errors in part of the page so one broken widget doesn't take down the app.
 * (Route-level errors are handled by the router's errorElement.)
 */
export class ErrorBoundary extends Component {
    state = { error: null };
    static getDerivedStateFromError(error) {
        return { error };
    }
    componentDidCatch(error, info) {
        if (import.meta.env.DEV) console.error(error, info.componentStack);
    }
    render() {
        if (!this.state.error) return this.props.children;
        if (this.props.fallback) return this.props.fallback;
        return (
            <div role="alert" className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-line p-8 text-center">
                <AlertTriangle className="size-5 text-warning" aria-hidden />
                <p className="text-sm text-fg-muted">{tx("This section couldn't be displayed.")}</p>
                <Button variant="secondary" size="sm" leftIcon={RefreshCw} onClick={() => this.setState({ error: null })}>
                    {tx("Try again")}
                </Button>
            </div>
        );
    }
}

/**
 * Breadcrumbs built from the matched routes' `handle.crumb` (string or (match) => string).
 *   { path: "settings", handle: { crumb: "Settings" }, children: [...] }
 */
export function Breadcrumbs({ className }) {
    const crumbs = useMatches()
        .filter((m) => m.handle?.crumb)
        .map((m) => ({ to: m.pathname, label: tx(typeof m.handle.crumb === "function" ? m.handle.crumb(m) : m.handle.crumb) }));
    if (crumbs.length < 2) return null;
    return (
        <nav aria-label={tx("Breadcrumb")} className={className}>
            <ol className="flex flex-wrap items-center gap-1 text-sm text-fg-subtle">
                {crumbs.map((c, i) => {
                    const last = i === crumbs.length - 1;
                    return (
                        <li key={c.to} className="flex items-center gap-1">
                            {last ? (
                                <span aria-current="page" className="text-fg-muted">
                                    {c.label}
                                </span>
                            ) : (
                                <Link to={c.to} className="hover:text-fg">
                                    {c.label}
                                </Link>
                            )}
                            {!last && <ChevronRight className="size-3.5" aria-hidden />}
                        </li>
                    );
                })}
            </ol>
        </nav>
    );
}
