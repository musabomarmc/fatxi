import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
    AlertTriangle,
    ArrowDownLeft,
    ArrowRight,
    ArrowUpRight,
    Boxes,
    CalendarClock,
    CalendarX2,
    Coins,
    HandCoins,
    History,
    LifeBuoy,
    PackageCheck,
    PackageOpen,
    PackagePlus,
    PackageX,
    Plus,
    Settings,
    ShieldAlert,
    ShoppingBag,
    ShoppingCart,
    TrendingUp,
    Truck,
    UserRound,
    Users,
    Vault,
    Wallet,
} from "lucide-react";
import { qs } from "../../lib/api.js";
import { useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useConfig } from "../../providers/ConfigProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { APP } from "../../config/app.js";
import { LogoTile } from "../../components/layout/Logo.jsx";
import { Alert, Badge, Breadcrumbs, Button, Card, CardHeader, EmptyState, MetricCard, Reveal, Segmented, Skeleton, Stagger, TechBackdrop } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { MOVEMENT_LABELS, isoDay, useMoney } from "../../modules/products/shared.js";
import { MyAccount } from "../../modules/sales/MyAccount.jsx";
import BusinessDashboard, { canSeeDashboard } from "./dashboard/BusinessDashboard.jsx";

/**
 * Fatxi Store home: a business dashboard shaped by the signed-in person's role and permissions.
 *   staff → today's money (sales, collections, profit, cash drawer, what is owed), stock position,
 *           what needs attention, recent activity, team
 *   customers → their account and how to reach the store
 * Every figure comes from the server, which only returns what the person may see.
 */

const useT = () => {
    const { t } = useTranslation();
    return (key, opts) => t(`home.${key}`, opts);
};

export default function Home() {
    const t = useT();
    useDocumentTitle(t("title"));
    const { user, can } = useAuth();
    const { moduleEnabled } = useConfig();
    const fmt = useFormat();
    const store = moduleEnabled("products") && can("products:view");
    const staff = user.role !== "customer";

    return (
        <div>
            <WelcomeBanner name={user.firstName} role={t(`roles.${user.role}`, { defaultValue: user.role })} date={fmt.weekdayLong(new Date())} store={store} />
            {store ? <StoreDashboard /> : staff ? <NoAccessYet /> : <CustomerHome />}
        </div>
    );
}

/* ─── Banner ────────────────────────────────────────────────────────────────── */

function WelcomeBanner({ name, role, date, store }) {
    const t = useT();
    const { can } = useAuth();
    const { moduleEnabled } = useConfig();
    const sales = store && moduleEnabled("sales");
    const shortcuts = [
        sales && can("sales:sell") && { to: "/sales/new", label: t("short.newSale"), icon: ShoppingCart },
        store && moduleEnabled("purchases") && can("purchases:create") && { to: "/purchases/new", label: t("short.newPurchase"), icon: ShoppingBag },
        store && moduleEnabled("expenses") && can("cash:register") && { to: "/cash", label: t("short.cash"), icon: Vault },
        store && can("products:create") && { to: "/products/new", label: t("short.newProduct"), icon: Plus },
        store && can("inventory:receive") && !moduleEnabled("purchases") && { to: "/products/list", label: t("short.receiveStock"), icon: PackagePlus },
        store && can("inventory:view-stock") && { to: "/inventory/low-stock", label: t("short.stockAlerts"), icon: AlertTriangle },
        can("staff:manage") && { to: "/staff", label: t("short.team"), icon: Users },
    ]
        .filter(Boolean)
        .slice(0, 6);
    return (
        <div className="mb-6 sm:mb-8">
            <Breadcrumbs className="mb-2" />
            <section className="brand-panel tone-brand relative overflow-hidden rounded-3xl bg-[linear-gradient(120deg,var(--brand-night),var(--brand-deeper)_45%,#141a6b)] px-6 py-7 shadow-card sm:px-8 sm:py-9">
                <TechBackdrop />
                {/* The glowing logo artwork, floating on the right. */}
                <LogoTile className="pointer-events-none absolute top-1/2 right-8 hidden w-[240px] -translate-y-1/2 animate-float p-3 xl:block" />
                <div className="relative xl:pr-[270px]">
                    <p className="text-xs font-semibold tracking-wider text-(--brand-lime) uppercase">
                        {APP.name} · {APP.tagline}
                    </p>
                    <h1 className="mt-2 text-2xl font-semibold tracking-tight text-fg sm:text-[30px]">{t("welcome", { name })}</h1>
                    <p className="mt-1 text-sm text-fg-muted sm:text-[15px]">
                        {date} · {role}
                    </p>
                    {shortcuts.length > 0 && (
                        <div className="mt-6 flex flex-wrap gap-2">
                            {shortcuts.map(({ to, label, icon: Icon }, i) => (
                                <Link
                                    key={to + label}
                                    to={to}
                                    data-no-underline
                                    className={cn(
                                        "inline-flex h-10 items-center gap-2 rounded-xl px-4 text-sm font-medium transition",
                                        i === 0
                                            ? "bg-(--brand-lime) font-semibold text-(--brand-deeper) shadow-[0_8px_22px_-8px_rgb(31_200_255/0.75)] hover:brightness-110"
                                            : "bg-white/10 text-fg ring-1 ring-white/15 hover:bg-white/15"
                                    )}
                                >
                                    <Icon className="size-4" aria-hidden />
                                    {label}
                                </Link>
                            ))}
                        </div>
                    )}
                </div>
            </section>
        </div>
    );
}

/* ─── Store dashboard (staff) ───────────────────────────────────────────────── */

function StoreDashboard() {
    const { user, can } = useAuth();
    const { moduleEnabled } = useConfig();
    // Owners, managers and anyone with a report permission get the business-intelligence dashboard.
    if (moduleEnabled("reports") && canSeeDashboard(can)) {
        return (
            <BusinessDashboard
                before={!user.twoFactorEnabled && <TwoFactorNudge />}
                after={can("staff:manage") && <TeamCard />}
            />
        );
    }
    return <BasicDashboard />;
}

function TwoFactorNudge() {
    const t = useT();
    return (
        <Alert
            tone="warning"
            title={t("twoFactor.title")}
            action={
                <Button size="sm" variant="secondary" to="/settings/security">
                    {t("twoFactor.action")}
                </Button>
            }
        >
            {t("twoFactor.text")}
        </Alert>
    );
}

/** Staff without report permissions: stock position, what needs attention, recent stock activity. */
function BasicDashboard() {
    const t = useT();
    const { user, can } = useAuth();
    const money = useMoney();
    const { data: s } = useApiQuery("/products/summary", { staleMs: 15_000 });
    const canStock = can("inventory:view-stock");
    const canBatches = can("inventory:view-batches");

    const tiles = [
        { label: t("stock.active"), value: s?.activeProducts, hint: s && t("stock.archived", { count: s.archivedProducts }), icon: PackageCheck, tone: "success", to: "/products/list" },
        canStock && { label: t("stock.low"), value: s?.lowStockProducts, hint: t("stock.lowHint"), icon: AlertTriangle, tone: "warning", to: "/inventory/low-stock" },
        canStock && { label: t("stock.out"), value: s?.outOfStockProducts, hint: t("stock.outHint"), icon: PackageX, tone: "danger", to: "/inventory/low-stock?status=out" },
        { label: t("stock.expiring"), value: s?.expiringBatches, hint: s && t("stock.expiringHint", { count: s.expiryWarningDays }), icon: CalendarClock, tone: "warning", to: canBatches ? "/inventory/expiring" : undefined },
        { label: t("stock.expired"), value: s?.expiredBatches, hint: s && t("stock.expiredHint", { count: s.productsWithExpiredStock }), icon: CalendarX2, tone: "danger", to: canBatches ? "/inventory/expiring?status=expired" : undefined },
        can("inventory:view-valuation") && { label: t("stock.value"), value: s && money(s.inventoryValue), hint: t("stock.valueHint"), icon: Coins, tone: "purple" },
    ].filter(Boolean);

    return (
        <Stagger className="space-y-6">
            {!user.twoFactorEnabled && (
                <Reveal>
                    <Alert
                        tone="warning"
                        title={t("twoFactor.title")}
                        action={
                            <Button size="sm" variant="secondary" to="/settings/security">
                                {t("twoFactor.action")}
                            </Button>
                        }
                    >
                        {t("twoFactor.text")}
                    </Alert>
                </Reveal>
            )}

            <BusinessToday />

            <Reveal>
                <h2 className="mb-3 text-sm font-semibold tracking-wide text-fg-muted uppercase">{t("stock.heading")}</h2>
                <div className="fit-stats gap-3">
                    {tiles.map((x) => (
                        <KpiTile key={x.label} {...x} />
                    ))}
                </div>
            </Reveal>

            <div className="grid gap-6 lg:grid-cols-5">
                <Reveal className="lg:col-span-3">{canStock || canBatches ? <NeedsAttention canStock={canStock} canBatches={canBatches} /> : <ProductsShortcut />}</Reveal>
                <Reveal className="lg:col-span-2">{can("inventory:view-movements") ? <RecentActivity /> : <ProductsShortcut compact />}</Reveal>
            </div>

            {can("staff:manage") && (
                <Reveal>
                    <TeamCard />
                </Reveal>
            )}
        </Stagger>
    );
}

/** Today's money: what was sold and collected, today's profit, the cash drawer, and what is owed. */
function BusinessToday() {
    const t = useT();
    const { can } = useAuth();
    const { moduleEnabled } = useConfig();
    const money = useMoney();
    const today = isoDay(0);
    const sales = moduleEnabled("sales") && (can("reports:finance") || can("customers:debts"));
    const profit = moduleEnabled("reports") && can("reports:profit");
    const cash = moduleEnabled("expenses") && can("cash:register");
    const suppliers = moduleEnabled("purchases") && can("suppliers:debts");
    const { data: f } = useApiQuery(sales ? "/finance/summary" : null, { staleMs: 15_000 });
    const { data: p } = useApiQuery(profit ? `/reports/profit${qs({ from: today, to: today })}` : null, { staleMs: 15_000 });
    const { data: c } = useApiQuery(cash ? "/cash/current" : null, { staleMs: 15_000 });
    const { data: sp } = useApiQuery(suppliers ? "/suppliers/summary" : null, { staleMs: 15_000 });

    const tiles = [
        sales && { label: t("money.salesToday"), value: f && money(f.salesToday), hint: f && t("money.salesTodayHint", { count: f.salesTodayCount, credit: money(f.creditGivenToday) }), icon: ShoppingCart, tone: "accent", to: can("sales:view") ? "/sales" : undefined },
        sales && { label: t("money.collectedToday"), value: f && money(f.collectedToday), hint: f?.refundedToday ? t("money.refunded", { amount: money(f.refundedToday) }) : t("money.collectedHint"), icon: HandCoins, tone: "success", to: can("reports:finance") ? "/finance" : undefined },
        profit && { label: t("money.profitToday"), value: p && money(p.summary.grossProfit), hint: p && t("money.profitHint", { margin: p.summary.grossMargin }), icon: TrendingUp, tone: p && p.summary.grossProfit < 0 ? "danger" : "success", to: "/reports" },
        cash && { label: t("money.cash"), value: c && (c.session ? money(c.session.expectedCash) : t("money.closed")), hint: c && (c.session ? t("money.cashHint", { number: c.session.sessionNumber }) : t("money.openDrawer")), icon: Vault, tone: c?.session ? "info" : "warning", to: "/cash" },
        sales && { label: t("money.customersOwe"), value: f && money(f.totalOutstanding), hint: f && (f.overdueInvoices ? t("money.overdue", { amount: money(f.overdueAmount), count: f.overdueInvoices }) : t("money.noOverdue")), icon: Wallet, tone: f?.overdueInvoices ? "danger" : "info", to: "/customers?status=debt" },
        suppliers && { label: t("money.weOwe"), value: sp && money(sp.totalOwed), hint: sp && (sp.overdueCount ? t("money.supplierOverdue", { amount: money(sp.overdueAmount) }) : t("money.suppliersHint", { count: sp.suppliersOwed })), icon: Truck, tone: sp?.overdueCount ? "warning" : "purple", to: "/suppliers?status=owed" },
    ].filter(Boolean);
    if (!tiles.length) return null;

    return (
        <Reveal>
            <h2 className="mb-3 text-sm font-semibold tracking-wide text-fg-muted uppercase">{t("money.heading")}</h2>
            <div className="fit-stats gap-3">
                {tiles.map((x) => (
                    <KpiTile key={x.label} {...x} />
                ))}
            </div>
        </Reveal>
    );
}


function KpiTile({ label, value, hint, icon, tone = "neutral", to }) {
    const attention = (tone === "warning" || tone === "danger") && typeof value === "number" && value > 0;
    return <MetricCard label={label} value={value} hint={hint} icon={icon} tone={tone} to={to} attention={attention} />;
}

/** Products that are low or out of stock, and batches about to expire — what to deal with today. */
function NeedsAttention({ canStock, canBatches }) {
    const t = useT();
    const fmt = useFormat();
    const [tab, setTab] = useState(canStock ? "low" : "expiring");
    const path = tab === "expiring" ? `/inventory/expiring${qs({ status: "expiring", limit: 6 })}` : `/inventory/low-stock${qs({ status: tab, limit: 6 })}`;
    const { data, loading } = useApiQuery(path, { staleMs: 15_000 });
    const options = [canStock && { value: "low", label: t("stock.low") }, canStock && { value: "out", label: t("stock.out") }, canBatches && { value: "expiring", label: t("attention.expiring") }].filter(Boolean);
    const moreTo = tab === "expiring" ? "/inventory/expiring" : `/inventory/low-stock${tab === "out" ? "?status=out" : ""}`;
    const packed = (stock) => {
        const parts = (stock?.packed ?? []).filter((x) => x.count > 0).map((x) => `${x.count} ${x.levelName}`);
        return parts.length ? parts.join(" · ") : t("attention.empty");
    };

    return (
        <Card className="h-full">
            <CardHeader
                icon={ShieldAlert}
                title={t("attention.title")}
                description={t("attention.subtitle")}
                action={
                    <Link to={moreTo} className="inline-flex items-center gap-1 text-sm font-medium text-accent-ink hover:underline">
                        {t("viewAll")} <ArrowRight className="size-3.5" aria-hidden />
                    </Link>
                }
            />
            <div className="border-b border-line px-5 py-3">
                <Segmented label={t("attention.title")} size="sm" value={tab} onChange={setTab} options={options} />
            </div>
            {loading || !data ? (
                <div className="space-y-2 p-5">
                    {Array.from({ length: 4 }, (_, i) => (
                        <Skeleton key={i} className="h-11" />
                    ))}
                </div>
            ) : !data.items.length ? (
                <EmptyState compact icon={PackageCheck} title={tab === "expiring" ? t("attention.noneExpiring") : tab === "out" ? t("attention.noneOut") : t("attention.noneLow")} description={t("attention.allGood")} />
            ) : (
                <ul className="divide-y divide-line">
                    {tab === "expiring"
                        ? data.items.map((b) => (
                              <AttentionRow
                                  key={b.id}
                                  to={`/products/${b.product.id}`}
                                  title={b.product.productName}
                                  detail={t("attention.batchLeft", { batch: b.batchNumber, quantity: fmt.number(b.remainingQuantity), unit: b.baseUnit ?? "" })}
                                  badge={<Badge tone="warning">{t("attention.expires", { date: fmt.date(b.expiresAt) })}</Badge>}
                              />
                          ))
                        : data.items.map((p) => (
                              <AttentionRow
                                  key={p.id}
                                  to={`/products/${p.id}`}
                                  title={p.productName}
                                  detail={`${fmt.number(p.stock.quantity)} ${p.baseUnit} · ${packed(p.stock)}${p.minimumStockQuantity ? ` · ${t("attention.minimum", { count: fmt.number(p.minimumStockQuantity) })}` : ""}`}
                                  badge={<Badge tone={p.stock.status === "out" ? "danger" : "warning"}>{p.stock.status === "out" ? t("stock.out") : t("stock.low")}</Badge>}
                              />
                          ))}
                </ul>
            )}
        </Card>
    );
}

const AttentionRow = ({ to, title, detail, badge }) => (
    <li>
        <Link to={to} data-no-underline className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-surface-2/60">
            <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-fg [overflow-wrap:anywhere]">{title}</p>
                <p className="text-xs text-fg-muted">{detail}</p>
            </div>
            {badge}
        </Link>
    </li>
);

const MOVE_ICON = { 1: ArrowDownLeft, "-1": ArrowUpRight, 0: PackageOpen };

function RecentActivity() {
    const t = useT();
    const { t: tt } = useTranslation();
    const fmt = useFormat();
    const { data, loading } = useApiQuery(`/inventory/movements${qs({ limit: 6 })}`, { staleMs: 15_000 });
    return (
        <Card className="h-full">
            <CardHeader
                icon={History}
                title={t("activity.title")}
                action={
                    <Link to="/inventory/movements" className="inline-flex items-center gap-1 text-sm font-medium text-accent-ink hover:underline">
                        {t("viewAll")} <ArrowRight className="size-3.5" aria-hidden />
                    </Link>
                }
            />
            {loading || !data ? (
                <div className="space-y-2 p-5">
                    {Array.from({ length: 4 }, (_, i) => (
                        <Skeleton key={i} className="h-11" />
                    ))}
                </div>
            ) : !data.items.length ? (
                <EmptyState compact icon={History} title={t("activity.empty")} description={t("activity.emptyHint")} />
            ) : (
                <ul className="divide-y divide-line">
                    {data.items.map((m) => {
                        const Icon = MOVE_ICON[m.direction];
                        return (
                            <li key={m.id}>
                                <Link to={`/products/${m.product.id}`} data-no-underline className="flex items-start gap-3 px-5 py-3 transition-colors hover:bg-surface-2/60">
                                    <span className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg", m.direction > 0 ? "bg-success-soft text-success" : m.direction < 0 ? "bg-danger-soft text-danger" : "bg-surface-2 text-fg-muted")}>
                                        <Icon className="size-4" aria-hidden />
                                    </span>
                                    <span className="min-w-0 flex-1">
                                        <span className="block text-sm font-medium text-fg [overflow-wrap:anywhere]">{m.product.productName}</span>
                                        <span className="block text-xs text-fg-muted">
                                            {tt(`movements.${m.type}`, { defaultValue: MOVEMENT_LABELS[m.type] ?? m.type })} · {m.direction < 0 ? "−" : m.direction > 0 ? "+" : ""}
                                            {m.quantity} {m.level?.levelName} · {m.actor.name}
                                        </span>
                                    </span>
                                    <span className="shrink-0 text-xs text-fg-subtle">{fmt.relative(m.createdAt)}</span>
                                </Link>
                            </li>
                        );
                    })}
                </ul>
            )}
        </Card>
    );
}

function ProductsShortcut({ compact }) {
    const t = useT();
    return (
        <Card className="h-full">
            <EmptyState
                compact={compact}
                icon={Boxes}
                title={t("productsCard.title")}
                description={t("productsCard.text")}
                action={
                    <Button variant="secondary" to="/products/list">
                        {t("productsCard.open")}
                    </Button>
                }
            />
        </Card>
    );
}

/** Managers: who's on the team, who still has to accept an invitation, who's suspended. */
function TeamCard() {
    const t = useT();
    const { data } = useApiQuery(`/staff/employees${qs({ role: "employee", status: "all", limit: 100 })}`, { staleMs: 30_000 });
    const items = data?.items ?? [];
    const invited = items.filter((e) => e.invitationPending).length;
    const inactive = items.filter((e) => e.status !== "active").length;
    const noPerms = items.filter((e) => e.status === "active" && !e.invitationPending && e.permissions.length === 0).length;
    return (
        <Card>
            <CardHeader
                icon={Users}
                title={t("team.title")}
                description={t("team.subtitle")}
                action={
                    <Button size="sm" variant="secondary" to="/staff">
                        {t("team.manage")}
                    </Button>
                }
            />
            <div className="grid gap-px overflow-hidden rounded-b-[inherit] bg-line sm:grid-cols-4">
                {[
                    { label: t("team.employees"), value: data ? data.total : null },
                    { label: t("team.invited"), value: data ? invited : null, warn: invited > 0 },
                    { label: t("team.noPermissions"), value: data ? noPerms : null, warn: noPerms > 0 },
                    { label: t("team.inactive"), value: data ? inactive : null },
                ].map((s) => (
                    <div key={s.label} className="bg-surface px-5 py-4">
                        <div className={cn("text-xl font-semibold tabular", s.warn ? "text-warning" : "text-fg")}>{s.value ?? <Skeleton className="h-6 w-10" />}</div>
                        <p className="text-xs text-fg-muted">{s.label}</p>
                    </div>
                ))}
            </div>
        </Card>
    );
}

/* ─── Other roles ───────────────────────────────────────────────────────────── */

function NoAccessYet() {
    const t = useT();
    return (
        <Card>
            <EmptyState
                icon={ShieldAlert}
                title={t("noAccess.title")}
                description={t("noAccess.text")}
                action={
                    <Button variant="secondary" to="/profile">
                        {t("noAccess.profile")}
                    </Button>
                }
            />
        </Card>
    );
}

function CustomerHome() {
    const t = useT();
    const { moduleEnabled } = useConfig();
    const links = [
        { to: "/profile", label: t("customer.profile"), text: t("customer.profileText"), icon: UserRound },
        { to: "/settings/account", label: t("customer.account"), text: t("customer.accountText"), icon: Settings },
        APP.contact.email && { href: `mailto:${APP.contact.email}`, label: t("customer.contact"), text: APP.contact.email, icon: LifeBuoy },
    ].filter(Boolean);
    return (
        <>
        {moduleEnabled("sales") && <MyAccount />}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {links.map(({ to, href, label, text, icon: Icon }) => {
                const inner = (
                    <Card interactive className="flex h-full items-start gap-3 p-5">
                        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-ink">
                            <Icon className="size-5" aria-hidden />
                        </span>
                        <span>
                            <span className="block font-medium text-fg">{label}</span>
                            <span className="block text-sm text-fg-muted">{text}</span>
                        </span>
                    </Card>
                );
                return href ? (
                    <a key={label} href={href} data-no-underline className="block">
                        {inner}
                    </a>
                ) : (
                    <Link key={label} to={to} data-no-underline className="block">
                        {inner}
                    </Link>
                );
            })}
        </div>
        </>
    );
}

