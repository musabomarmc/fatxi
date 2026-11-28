import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "../../lib/utils.js";
import { IconButton } from "./Button.jsx";
import { tx } from "../../i18n/tx.js";

/**
 * Data table. Columns: [{ key, header, render?(row), className?, hideBelow?: "sm"|"md"|"lg" }].
 * Scrolls horizontally inside its card on narrow screens (never the page).
 */
export function Table({ columns, rows, rowKey = "id", caption, empty, loading, onRowClick }) {
    const hide = { sm: "hidden sm:table-cell", md: "hidden md:table-cell", lg: "hidden lg:table-cell" };
    return (
        <div className="scrollbar-thin overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-sm">
                {caption && <caption className="sr-only">{caption}</caption>}
                <thead>
                    <tr className="border-b border-line bg-surface-2/60">
                        {columns.map((c) => (
                            <th key={c.key} scope="col" className={cn("px-5 py-3 text-left text-[11px] font-semibold tracking-wider text-fg-muted uppercase", hide[c.hideBelow], c.className)}>
                                {c.header}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody className={cn("transition-opacity", loading && "opacity-50")}>
                    {rows.map((row) => (
                        <tr
                            key={row[rowKey]}
                            onClick={onRowClick ? () => onRowClick(row) : undefined}
                            className={cn("border-b border-line transition-[background-color,box-shadow] duration-150 last:border-0 hover:bg-accent-soft/30 hover:shadow-[inset_3px_0_0_var(--accent)]", onRowClick && "cursor-pointer")}
                        >
                            {columns.map((c) => (
                                <td key={c.key} className={cn("px-5 py-3 align-middle text-fg", hide[c.hideBelow], c.className)}>
                                    {c.render ? c.render(row) : row[c.key]}
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
            {!rows.length && !loading && empty}
        </div>
    );
}

export function Pagination({ page, pages, total, onChange, label = "results" }) {
    if (!total) return null;
    return (
        <nav aria-label={tx("Pagination")} className="flex items-center justify-between gap-3 border-t border-line px-5 py-3 text-sm text-fg-muted">
            <span className="tabular">
                {tx("Page")} {page} {tx("of")} {pages} · {total} {label}
            </span>
            <div className="flex gap-1">
                <IconButton icon={ChevronLeft} label={tx("Previous page")} size="sm" variant="secondary" disabled={page <= 1} onClick={() => onChange(page - 1)} />
                <IconButton icon={ChevronRight} label={tx("Next page")} size="sm" variant="secondary" disabled={page >= pages} onClick={() => onChange(page + 1)} />
            </div>
        </nav>
    );
}
