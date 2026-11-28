import { useState } from "react";
import { KeyRound, Settings2, UserRound, Users } from "lucide-react";
import { api } from "../../lib/api.js";
import { useAction, useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Alert, Badge, Button, Card, CardHeader, Dialog, EmptyState, ErrorState, SearchInput, Segmented, SettingRow, Skeleton, Switch } from "../../components/ui/index.js";
import { AccountBadge } from "./CustomerManage.jsx";
import { useT } from "./shared.js";

/**
 * Administration → Customer permissions: what customers can see and do when they sign in.
 * One set of switches for everyone, and an optional different setting for a single customer.
 */
export default function CustomerPortalPage() {
    const t = useT();
    useDocumentTitle(t("portal.title"));
    const toast = useToast();
    const { data, error, reload } = useApiQuery("/customer-permissions", { staleMs: 0 });
    const [search, setSearch] = useState("");
    const [editing, setEditing] = useState(null);
    const save = useAction(async (patch) => {
        await api.put("/customer-permissions", patch);
        reload();
        toast.success(t("portal.saved"));
    });

    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!data) return <Skeleton className="h-96" />;
    const label = (p) => t(`portal.perm.${p.key}.label`, { defaultValue: p.label });
    const help = (p) => t(`portal.perm.${p.key}.text`, { defaultValue: p.description });
    const q = search.trim().toLowerCase();
    const customers = data.customers.filter((c) => !q || c.name.toLowerCase().includes(q) || c.phone.includes(q) || c.email.toLowerCase().includes(q));

    return (
        <div className="space-y-6">
            <PageHeader eyebrow={t("portal.eyebrow")} title={t("portal.title")} description={t("portal.subtitle")} />

            <Card>
                <CardHeader icon={Settings2} title={t("portal.allCustomers")} description={t("portal.allCustomersText")} />
                <div className="divide-y divide-line px-5 pb-5">
                    {save.error && <Alert tone="danger">{save.error.message}</Alert>}
                    {data.permissions.map((p) => (
                        <SettingRow key={p.key} title={label(p)} description={help(p)} className="py-4 first:pt-4">
                            <Switch checked={Boolean(data.store[p.key])} disabled={save.loading} onChange={(v) => save.run({ [p.key]: v })} label={label(p)} />
                        </SettingRow>
                    ))}
                </div>
            </Card>

            <Card>
                <CardHeader icon={Users} title={t("portal.oneCustomer")} description={t("portal.oneCustomerText")} />
                <div className="border-b border-line px-5 pb-4">
                    <SearchInput value={search} onChange={setSearch} placeholder={t("customers.searchPlaceholder")} />
                </div>
                {!customers.length ? (
                    <EmptyState compact icon={KeyRound} title={t("portal.noCustomers")} description={t("portal.noCustomersText")} />
                ) : (
                    <ul className="divide-y divide-line">
                        {customers.map((c) => {
                            const changed = data.permissions.filter((p) => c.overrides[p.key] !== null);
                            return (
                                <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                                    <div className="flex min-w-0 items-center gap-3">
                                        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-ink">
                                            <UserRound className="size-4" aria-hidden />
                                        </span>
                                        <div className="min-w-0">
                                            <p className="flex flex-wrap items-center gap-2 font-medium text-fg">
                                                {c.name} <AccountBadge customer={c} />
                                            </p>
                                            <p className="truncate text-xs text-fg-muted">{[c.email, c.phone].filter(Boolean).join(" · ")}</p>
                                            <p className="mt-1 flex flex-wrap gap-1">
                                                {changed.length ? (
                                                    changed.map((p) => (
                                                        <Badge key={p.key} tone={c.overrides[p.key] ? "success" : "danger"}>
                                                            {c.overrides[p.key] ? "✓" : "✗"} {label(p)}
                                                        </Badge>
                                                    ))
                                                ) : (
                                                    <span className="text-xs text-fg-subtle">{t("portal.sameAsAll")}</span>
                                                )}
                                            </p>
                                        </div>
                                    </div>
                                    <Button size="sm" variant="secondary" leftIcon={KeyRound} onClick={() => setEditing(c)}>
                                        {t("portal.change")}
                                    </Button>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </Card>

            {editing && <CustomerPortalDialog customer={editing} permissions={data.permissions} store={data.store} label={label} onClose={() => setEditing(null)} onSaved={reload} />}
        </div>
    );
}

/** One customer's permissions: follow everyone's setting, or always on / always off. */
function CustomerPortalDialog({ customer: c, permissions, store, label, onClose, onSaved }) {
    const t = useT();
    const toast = useToast();
    const [v, setV] = useState(() => Object.fromEntries(permissions.map((p) => [p.key, c.overrides[p.key] === null ? "default" : c.overrides[p.key] ? "on" : "off"])));
    const save = useAction(async () => {
        const body = Object.fromEntries(permissions.map((p) => [p.key, v[p.key] === "default" ? null : v[p.key] === "on"]));
        await api.put(`/customer-permissions/${c.id}`, body);
        toast.success(t("portal.saved"), c.name);
        onSaved?.();
        onClose();
    });
    return (
        <Dialog
            open
            onClose={onClose}
            icon={KeyRound}
            size="lg"
            title={t("portal.customerTitle")}
            description={c.name}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t("common.cancel")}
                    </Button>
                    <Button loading={save.loading} onClick={() => save.run()}>
                        {t("account.save")}
                    </Button>
                </>
            }
        >
            <div className="divide-y divide-line pb-3">
                {save.error && <Alert tone="danger">{save.error.message}</Alert>}
                {permissions.map((p) => (
                    <div key={p.key} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                        <span className="text-sm font-medium text-fg">{label(p)}</span>
                        <Segmented
                            label={label(p)}
                            size="sm"
                            value={v[p.key]}
                            onChange={(x) => setV((s) => ({ ...s, [p.key]: x }))}
                            options={[
                                { value: "default", label: `${t("portal.likeAll")} (${store[p.key] ? t("portal.on") : t("portal.off")})` },
                                { value: "on", label: t("portal.on") },
                                { value: "off", label: t("portal.off") },
                            ]}
                        />
                    </div>
                ))}
                <p className="pt-3 text-xs text-fg-subtle">{t("portal.ordersNeedProducts")}</p>
            </div>
        </Dialog>
    );
}
