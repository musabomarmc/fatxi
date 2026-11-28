import { useState } from "react";
import { Ban, Download, Plus, Receipt, Settings2, Tags, Wallet } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { invalidate, useAction, useApiQuery, useDebounce, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Alert, Badge, Button, Card, ConfirmDialog, Dialog, EmptyState, ErrorState, Field, Input, Pagination, Segmented, Select, Skeleton, Table, TechBackdrop, Textarea } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { METHODS, downloadCsv, isoDay, newIdempotencyKey, presetRange, useMoney, useT } from "./shared.js";
import { tx } from "../../i18n/tx.js";

export const refreshMoney = () => ["/expenses", "/cash"].forEach(invalidate);

/** Colours for the category split (brand glow first). */
const SPLIT = ["var(--brand-blue)", "var(--brand-cyan)", "var(--brand-violet)", "var(--brand-magenta)", "oklch(0.7 0.15 60)", "var(--fg-subtle)"];

/** Money spent in the period, split by category, with the finance motion graphics. */
function ExpensesHero({ sum }) {
    const t = useT();
    const money = useMoney();
    const total = sum?.total ?? 0;
    const cats = (sum?.byCategory ?? []).filter((c) => c.total > 0);
    const top = cats.slice(0, 5);
    const rest = cats.slice(5).reduce((a, c) => a + c.total, 0);
    const parts = rest > 0 ? [...top, { category: "…", total: rest }] : top;
    return (
        <Card className="tone-brand relative mb-6 animate-rise overflow-hidden">
            <span className="absolute inset-x-0 top-0 z-10 h-1 bg-[linear-gradient(90deg,var(--brand-cyan),var(--brand-blue),var(--brand-violet),var(--brand-magenta))]" aria-hidden />
            <TechBackdrop variant="finance" />
            <div className="relative flex flex-wrap items-center gap-6 p-5 sm:p-6">
                <span className="animate-float grid size-16 shrink-0 place-items-center rounded-2xl bg-[linear-gradient(135deg,var(--tone),var(--tone-2))] text-white shadow-[0_10px_26px_-10px_var(--tone-2)]">
                    <Wallet className="size-7" aria-hidden />
                </span>
                <div className="min-w-0 flex-1 basis-64">
                    <p className="flex items-center gap-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
                        <span className="relative flex size-2" aria-hidden>
                            <span className="absolute inline-flex size-full animate-ping-soft rounded-full bg-[var(--tone)]" />
                            <span className="relative inline-flex size-2 rounded-full bg-[var(--tone-2)]" />
                        </span>
                        {t("kpiTotal")}
                    </p>
                    {sum ? (
                        <>
                            <p className="mt-1 text-3xl font-bold tracking-tight [overflow-wrap:anywhere] text-danger tabular sm:text-4xl">{money(total)}</p>
                            <p className="text-sm text-fg-muted">{t("kpiCount", { count: sum.count })}</p>
                        </>
                    ) : (
                        <Skeleton className="mt-2 h-9 w-48" />
                    )}
                    {parts.length > 0 && (
                        <>
                            <div className="mt-4 flex h-2.5 overflow-hidden rounded-full bg-surface-2">
                                {parts.map((c, i) => (
                                    <div key={c.category} className="tech-bar h-full" style={{ width: `${(c.total / total) * 100}%`, background: SPLIT[i % SPLIT.length] }} title={c.category} />
                                ))}
                            </div>
                            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                                {parts.map((c, i) => (
                                    <li key={c.category} className="flex items-center gap-1.5 text-fg-muted">
                                        <span className="size-2 rounded-full" style={{ background: SPLIT[i % SPLIT.length] }} aria-hidden />
                                        <span className="font-medium text-fg">{c.category}</span>
                                        <span className="tabular">
                                            {money(c.total)} · {Math.round((c.total / total) * 100)}%
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </>
                    )}
                </div>
            </div>
        </Card>
    );
}

export function ExpensesPage() {
    const t = useT();
    useDocumentTitle(t("title"));
    const { can } = useAuth();
    const fmt = useFormat();
    const money = useMoney();
    const [preset, setPreset] = useState("month");
    const [range, setRange] = useState(() => presetRange("month"));
    const [categoryId, setCategoryId] = useState("");
    const [search, setSearch] = useState("");
    const [page, setPage] = useState(1);
    const [adding, setAdding] = useState(false);
    const [managing, setManaging] = useState(false);
    const [voiding, setVoiding] = useState(null);
    const q = useDebounce(search.trim(), 300);
    const { data: cats } = useApiQuery("/expenses/categories", { staleMs: 60_000 });
    const { data, error, loading, fetching, reload } = useApiQuery(`/expenses${qs({ ...range, categoryId, search: q, page, limit: 20 })}`, { staleMs: 5_000 });
    const { data: sum } = useApiQuery(`/expenses/summary${qs(range)}`, { staleMs: 5_000 });

    const choosePreset = (p) => {
        setPreset(p);
        if (p !== "custom") setRange(presetRange(p));
        setPage(1);
    };
    const exportCsv = async () => {
        const all = await api.get(`/expenses${qs({ ...range, categoryId, search: q, limit: 200 })}`);
        downloadCsv(`expenses-${range.from || "all"}-${range.to || "all"}.csv`, [t("number"), t("date"), t("category"), t("description"), t("payee"), t("method"), t("amount"), t("voided")], all.items.map((e) => [e.expenseNumber, fmt.date(e.spentAt), e.category.name, e.description, e.payee, t(`methods.${e.method}`), e.amount, e.voided ? e.voidReason : ""]));
    };

    const columns = [
        { key: "num", header: t("number"), render: (e) => <span className="font-mono text-sm">{e.expenseNumber}</span> },
        { key: "date", header: t("date"), render: (e) => fmt.date(e.spentAt) },
        {
            key: "what",
            header: t("category"),
            render: (e) => (
                <div className="min-w-0">
                    <p className="font-medium text-fg">{e.category.name}</p>
                    {(e.description || e.payee) && <p className="truncate text-xs text-fg-muted">{[e.description, e.payee].filter(Boolean).join(" · ")}</p>}
                </div>
            ),
        },
        { key: "method", header: t("method"), hideBelow: "md", render: (e) => t(`methods.${e.method}`) },
        { key: "amount", header: t("amount"), className: "text-right", render: (e) => <span className={cn("font-semibold tabular", e.voided ? "text-fg-subtle line-through" : "text-danger")}>{money(e.amount)}</span> },
        { key: "by", header: t("by"), hideBelow: "lg", render: (e) => e.createdBy.name },
        {
            key: "actions",
            header: <span className="sr-only">{tx("Actions")}</span>,
            className: "text-right",
            render: (e) =>
                e.voided ? (
                    <Badge title={e.voidReason}>{t("voided")}</Badge>
                ) : can("expenses:void") ? (
                    <Button size="xs" variant="ghost" leftIcon={Ban} onClick={() => setVoiding(e)}>
                        {t("void")}
                    </Button>
                ) : null,
        },
    ];

    return (
        <div>
            <PageHeader
                eyebrow={t("eyebrow")}
                title={t("title")}
                description={t("subtitle")}
                actions={
                    <>
                        {can("expenses:categories") && (
                            <Button variant="secondary" leftIcon={Tags} onClick={() => setManaging(true)}>
                                {t("categories")}
                            </Button>
                        )}
                        {can("expenses:create") && (
                            <Button leftIcon={Plus} onClick={() => setAdding(true)}>
                                {t("add")}
                            </Button>
                        )}
                    </>
                }
            />
            <ExpensesHero sum={sum} />
            <Card>
                <div className="flex flex-col gap-3 border-b border-line p-4 xl:flex-row xl:items-center">
                    <Segmented
                        label={t("period")}
                        size="sm"
                        value={preset}
                        onChange={choosePreset}
                        options={[
                            { value: "today", label: t("today") },
                            { value: "week", label: t("week") },
                            { value: "month", label: t("month") },
                            { value: "custom", label: t("custom") },
                        ]}
                    />
                    {preset === "custom" && (
                        <div className="flex gap-2">
                            <Input type="date" value={range.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} className="h-9 w-40!" aria-label={t("from")} />
                            <Input type="date" value={range.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} className="h-9 w-40!" aria-label={t("to")} />
                        </div>
                    )}
                    <Select
                        aria-label={t("category")}
                        value={categoryId}
                        onChange={(e) => {
                            setCategoryId(e.target.value);
                            setPage(1);
                        }}
                        className="h-9 xl:w-48!"
                        options={[{ value: "", label: t("allCategories") }, ...(cats?.items ?? []).map((c) => ({ value: c.id, label: c.name }))]}
                    />
                    <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("search")} className="h-9 xl:w-56!" aria-label={t("search")} />
                    <Button size="sm" variant="secondary" leftIcon={Download} onClick={exportCsv} className="xl:ml-auto">
                        CSV
                    </Button>
                </div>
                {error && !data ? (
                    <ErrorState error={error} onRetry={reload} />
                ) : loading ? (
                    <Skeleton className="m-5 h-60" />
                ) : (
                    <>
                        <div className="border-b border-line px-5 py-3 text-sm">
                            {t("periodTotal")}: <strong className="text-danger tabular">{money(data.totals.amount)}</strong>
                        </div>
                        <Table caption={t("title")} columns={columns} rows={data.items} loading={fetching} empty={<EmptyState compact icon={Receipt} title={t("empty")} description={t("emptyHint")} />} />
                        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={t("title").toLowerCase()} />
                    </>
                )}
            </Card>
            {adding && <ExpenseDialog categories={cats?.items ?? []} onClose={() => setAdding(false)} />}
            {managing && <CategoriesDialog onClose={() => setManaging(false)} />}
            {voiding && <VoidDialog expense={voiding} onClose={() => setVoiding(null)} />}
        </div>
    );
}

export function ExpenseDialog({ categories, onClose, onSaved }) {
    const t = useT();
    const toast = useToast();
    const money = useMoney();
    const [v, setV] = useState({ categoryId: "", amount: "", method: "cash", spentAt: isoDay(0), description: "", payee: "", reference: "" });
    const [key] = useState(newIdempotencyKey);
    const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }));
    const save = useAction(async () => {
        const res = await api.post("/expenses", { ...v, idempotencyKey: key });
        refreshMoney();
        toast.success(t("saved"), `${res.expense.expenseNumber} · ${res.expense.category.name} · ${money(res.expense.amount)}`);
        onSaved?.(res.expense);
        onClose();
    });
    return (
        <Dialog
            open
            onClose={onClose}
            icon={Receipt}
            title={t("add")}
            description={t("addHint")}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t("cancel")}
                    </Button>
                    <Button type="submit" form="expense-form" loading={save.loading}>
                        {t("save")}
                    </Button>
                </>
            }
        >
            <form
                id="expense-form"
                noValidate
                className="grid gap-3 pb-2 sm:grid-cols-2"
                onSubmit={(e) => {
                    e.preventDefault();
                    save.run();
                }}
            >
                {save.error && !Object.keys(save.fieldErrors).length && <Alert tone="danger" className="sm:col-span-2">{save.error.message}</Alert>}
                <Field label={t("category")} error={save.fieldErrors.categoryId}>
                    <Select value={v.categoryId} onChange={set("categoryId")} options={[{ value: "", label: t("chooseCategory") }, ...categories.map((c) => ({ value: c.id, label: c.name }))]} autoFocus />
                </Field>
                <Field label={t("amount")} error={save.fieldErrors.amount}>
                    <Input type="number" inputMode="decimal" min={0} step="0.01" value={v.amount} onChange={set("amount")} className="font-semibold" />
                </Field>
                <Field label={t("method")}>
                    <Select value={v.method} onChange={set("method")} options={METHODS.map((m) => ({ value: m, label: t(`methods.${m}`) }))} />
                </Field>
                <Field label={t("date")} error={save.fieldErrors.spentAt}>
                    <Input type="date" max={isoDay(0)} value={v.spentAt} onChange={set("spentAt")} />
                </Field>
                <Field label={t("description")} optional className="sm:col-span-2">
                    <Input value={v.description} onChange={set("description")} maxLength={300} placeholder={t("descriptionPlaceholder")} />
                </Field>
                <Field label={t("payee")} optional>
                    <Input value={v.payee} onChange={set("payee")} maxLength={120} />
                </Field>
                <Field label={t("reference")} optional>
                    <Input value={v.reference} onChange={set("reference")} maxLength={80} />
                </Field>
                {v.method === "cash" && <p className="text-xs text-fg-muted sm:col-span-2">{t("cashNote")}</p>}
            </form>
        </Dialog>
    );
}

function VoidDialog({ expense, onClose }) {
    const t = useT();
    const toast = useToast();
    const money = useMoney();
    const [reason, setReason] = useState("");
    const run = useAction(async () => {
        try {
            await api.post(`/expenses/${expense.id}/void`, { reason });
            refreshMoney();
            toast.success(t("voided"), expense.expenseNumber);
            onClose();
        } catch (err) {
            toast.fromError(err, err.message);
            return false;
        }
    });
    return (
        <ConfirmDialog open onClose={onClose} onConfirm={() => run.run()} loading={run.loading} tone="danger" title={t("voidTitle")} description={`${expense.expenseNumber} · ${expense.category.name} · ${money(expense.amount)} — ${t("voidText")}`} confirmLabel={t("void")}>
            <Field label={t("reason")}>
                <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
            </Field>
        </ConfirmDialog>
    );
}

function CategoriesDialog({ onClose }) {
    const t = useT();
    const toast = useToast();
    const { data, reload } = useApiQuery("/expenses/categories?includeArchived=true");
    const [name, setName] = useState("");
    const add = useAction(async () => {
        await api.post("/expenses/categories", { name });
        setName("");
        invalidate("/expenses/categories");
        reload();
    });
    const toggle = async (c) => {
        try {
            await api.patch(`/expenses/categories/${c.id}`, { isArchived: !c.isArchived });
            invalidate("/expenses/categories");
            reload();
        } catch (err) {
            toast.fromError(err, err.message);
        }
    };
    return (
        <Dialog open onClose={onClose} icon={Settings2} title={t("categories")} description={t("categoriesHint")}>
            <div className="space-y-4 pb-3">
                <form
                    className="flex gap-2"
                    onSubmit={(e) => {
                        e.preventDefault();
                        add.run();
                    }}
                >
                    <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("newCategory")} maxLength={60} aria-label={t("newCategory")} />
                    <Button type="submit" leftIcon={Plus} loading={add.loading} disabled={name.trim().length < 2}>
                        {t("addCategory")}
                    </Button>
                </form>
                {add.error && <Alert tone="danger">{add.error.message}</Alert>}
                <ul className="divide-y divide-line rounded-xl border border-line">
                    {(data?.items ?? []).map((c) => (
                        <li key={c.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-sm">
                            <span className={cn("text-fg", c.isArchived && "text-fg-subtle line-through")}>{c.name}</span>
                            <Button size="xs" variant="ghost" onClick={() => toggle(c)}>
                                {c.isArchived ? t("restore") : t("hide")}
                            </Button>
                        </li>
                    ))}
                </ul>
            </div>
        </Dialog>
    );
}

