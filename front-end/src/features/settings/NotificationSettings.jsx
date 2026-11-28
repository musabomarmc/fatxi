import { useCallback, useEffect, useState } from "react";
import { BellRing, Laptop, Moon, Play, SendHorizonal, Smartphone, Trash2, Volume2 } from "lucide-react";
import { api } from "../../lib/api.js";
import { playChime } from "../../lib/notify.js";
import { currentSubscription, disablePush, enablePush, permissionState, pushSupport } from "../../lib/push.js";
import { invalidate, useAction, useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { usePreferences, useFormat } from "../../providers/PreferencesProvider.jsx";
import { useNotifications } from "../../providers/NotificationsProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { CategoryIcon } from "../../components/layout/NotificationItem.jsx";
import { Alert, Badge, Button, Card, CardHeader, Input, SettingRow, Skeleton, Switch } from "../../components/ui/index.js";
import { SettingsCard } from "./SettingsLayout.jsx";
import { tx } from "../../i18n/tx.js";
import { translateServer } from "../../i18n/server.js";

export default function NotificationSettings() {
    useDocumentTitle(tx("Notification settings"));
    const { prefs, update } = usePreferences();
    const n = prefs.notifications;
    const { sendTest, categories } = useNotifications();
    const toast = useToast();
    const test = useAction(async () => {
        if (await sendTest()) toast.info(tx("Test notification sent"), tx("Check the bell, your inbox and this device."));
    });

    return (
        <>
            <SettingsCard
                title={tx("Delivery channels")}
                description={tx("Turn whole channels on or off. Fine-tune each category below.")}
                icon={BellRing}
                action={
                    <Button variant="secondary" size="sm" leftIcon={SendHorizonal} onClick={() => test.run()} loading={test.loading}>
                        {tx("Send test")}
                    </Button>
                }
            >
                <SettingRow title={tx("In-app notifications")} description={tx("The bell and notification center. Security alerts always appear here.")}>
                    <Switch checked={n.inApp} onChange={(v) => update({ notifications: { inApp: v } })} label={tx("In-app notifications")} />
                </SettingRow>
                <SettingRow title={tx("Email notifications")} description={tx("Sent to your account email for the categories you choose.")}>
                    <Switch checked={n.email} onChange={(v) => update({ notifications: { email: v } })} label={tx("Email notifications")} />
                </SettingRow>
                <PushRow />
            </SettingsCard>

            <Card>
                <CardHeader title={tx("Categories")} description={tx("Choose where each type of notification is delivered.")} />
                <div className="scrollbar-thin overflow-x-auto">
                    <table className="w-full min-w-[520px] text-sm">
                        <caption className="sr-only">{tx("Notification channels per category")}</caption>
                        <thead>
                            <tr className="border-b border-line text-xs text-fg-subtle">
                                <th scope="col" className="px-5 py-2.5 text-left font-medium">
                                    {tx("Category")}
                                </th>
                                {["In-app", "Email", "Push"].map((h) => (
                                    <th key={h} scope="col" className="w-24 px-3 py-2.5 text-center font-medium">
                                        {tx(h)}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {categories.map((meta) => {
                                const key = meta.id;
                                const cat = n.categories[key] ?? {};
                                return (
                                    <tr key={key} className="border-b border-line last:border-0">
                                        <th scope="row" className="px-5 py-3.5 text-left font-normal">
                                            <span className="flex items-center gap-2.5">
                                                <CategoryIcon id={key} className="size-4 text-fg-subtle" aria-hidden />
                                                <span>
                                                    <span className="block font-medium text-fg">{translateServer(meta.label)}</span>
                                                    <span className="block text-xs text-fg-muted">{translateServer(meta.description)}</span>
                                                </span>
                                            </span>
                                        </th>
                                        {["inApp", "email", "push"].map((ch) => {
                                            const locked = meta.locked?.includes(ch);
                                            const masterOff = !n[ch];
                                            return (
                                                <td key={ch} className="px-3 py-3.5 text-center">
                                                    <span className="inline-flex" title={locked ? tx("Always on for this category") : masterOff ? tx("This channel is turned off above") : undefined}>
                                                        <Switch
                                                            size="sm"
                                                            checked={locked ? true : cat[ch] && !masterOff}
                                                            disabled={locked || masterOff}
                                                            onChange={(v) => update({ notifications: { categories: { [key]: { [ch]: v } } } }, { silent: true })}
                                                            label={tx("{{v0}} via {{v1}}", { v0: translateServer(meta.label), v1: ch === "inApp" ? tx("in-app") : tx(ch) })}
                                                        />
                                                    </span>
                                                </td>
                                            );
                                        })}
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </Card>

            <SettingsCard title={tx("Sound & quiet hours")} icon={Volume2}>
                <SettingRow title={tx("Notification sound")} description={tx("Play a soft chime when a notification arrives while the app is open.")}>
                    <div className="flex items-center gap-2">
                        <Button variant="ghost" size="sm" leftIcon={Play} onClick={playChime}>
                            {tx("Preview")}
                        </Button>
                        <Switch checked={n.sound} onChange={(v) => update({ notifications: { sound: v } })} label={tx("Notification sound")} />
                    </div>
                </SettingRow>
                <SettingRow title={tx("Do Not Disturb")} description={tx("Silence sounds, pop-ups and device push during these hours. Notifications still appear in the notification center.")}>
                    <Switch checked={n.dnd.enabled} onChange={(v) => update({ notifications: { dnd: { enabled: v } } })} label={tx("Do Not Disturb")} />
                </SettingRow>
                {n.dnd.enabled && <QuietHours dnd={n.dnd} onSave={(dnd) => update({ notifications: { dnd } })} />}
            </SettingsCard>
        </>
    );
}

function QuietHours({ dnd, onSave }) {
    const fmt = useFormat();
    const [start, setStart] = useState(dnd.start);
    const [end, setEnd] = useState(dnd.end);
    const dirty = start !== dnd.start || end !== dnd.end;
    return (
        <div className="flex flex-wrap items-end gap-3 py-4 last:pb-0">
            <Moon className="mb-2.5 size-4 text-fg-subtle" aria-hidden />
            <label className="space-y-1 text-sm">
                <span className="block text-fg-muted">{tx("From")}</span>
                <Input type="time" value={start} onChange={(e) => setStart(e.target.value)} className="w-32" />
            </label>
            <label className="space-y-1 text-sm">
                <span className="block text-fg-muted">{tx("Until")}</span>
                <Input type="time" value={end} onChange={(e) => setEnd(e.target.value)} className="w-32" />
            </label>
            <Button size="sm" disabled={!dirty || !start || !end} onClick={() => onSave({ start, end })} className="mb-1">
                {tx("Save hours")}
            </Button>
            <p className="w-full text-xs text-fg-subtle">{tx("Uses your time zone (")}{fmt.timeZone.replace(/_/g, " ")}{tx("). Windows that cross midnight are supported.")}</p>
        </div>
    );
}

/** Device push: support detection, contextual permission request, this-device status and device list. */
function PushRow() {
    const toast = useToast();
    const fmt = useFormat();
    const { prefs, update } = usePreferences();
    const config = useApiQuery("/notifications/push/config");
    const [subscribed, setSubscribed] = useState(null);
    const [permission, setPermission] = useState(permissionState());
    const support = pushSupport();

    const check = useCallback(async () => {
        const sub = await currentSubscription().catch(() => null);
        setSubscribed(Boolean(sub));
        setPermission(permissionState());
    }, []);
    useEffect(() => {
        let cancelled = false;
        currentSubscription()
            .catch(() => null)
            .then((sub) => {
                if (cancelled) return;
                setSubscribed(Boolean(sub));
                setPermission(permissionState());
            });
        return () => {
            cancelled = true;
        };
    }, []);

    const enable = useAction(async () => {
        try {
            await enablePush(config.data.publicKey);
            await update({ notifications: { push: true } }, { silent: true });
            toast.success(tx("Push notifications enabled"), tx("This device will now receive notifications."));
        } catch (err) {
            toast.error(err.code === "DENIED" ? tx("Notifications are blocked") : tx("Couldn't enable push"), err.message);
        } finally {
            await check();
            invalidate("/notifications/push/config");
        }
    });
    const disable = useAction(async () => {
        await disablePush();
        toast.success(tx("Push turned off for this device"));
        await check();
        invalidate("/notifications/push/config");
    });
    const removeDevice = useAction(async (id) => {
        await api.del(`/notifications/push/devices/${id}`);
        invalidate("/notifications/push/config");
        await check();
        toast.success(tx("Device removed"));
    });

    let control;
    let note = null;
    if (!support.supported) {
        control = <Badge>{tx("Unavailable")}</Badge>;
        note =
            support.reason === "ios-install"
                ? "On iPhone and iPad, add this app to your Home Screen (Share → Add to Home Screen), then open it from there to enable push."
                : support.reason === "insecure"
                  ? "Push requires HTTPS (or localhost)."
                  : "This browser doesn't support push notifications.";
    } else if (config.loading) {
        control = <Skeleton className="h-8 w-28" />;
    } else if (!config.data?.enabled) {
        control = <Badge>{tx("Not configured")}</Badge>;
        note = tx("Device push isn't enabled on this server (it needs VAPID keys and FEATURE_PUSH=true).");
    } else if (permission === "denied") {
        control = <Badge tone="danger">{tx("Blocked")}</Badge>;
        note = "Notifications are blocked for this site. Allow them in your browser's site settings (click the icon left of the address bar), then reload.";
    } else if (subscribed) {
        control = (
            <Button variant="secondary" size="sm" onClick={() => disable.run()} loading={disable.loading}>
                {tx("Turn off on this device")}
            </Button>
        );
    } else {
        control = (
            <Button size="sm" onClick={() => enable.run()} loading={enable.loading}>
                {tx("Enable on this device")}
            </Button>
        );
    }

    const devices = config.data?.devices ?? [];
    return (
        <>
            <SettingRow
                title={
                    <span className="flex items-center gap-2">
                        {tx("Device push notifications")} {subscribed && <Badge tone="success">{tx("On for this device")}</Badge>}
                    </span>
                }
                description={tx("Operating-system notifications, even when this tab is closed. Your browser will ask for permission.")}
            >
                <div className="flex items-center gap-2">
                    {control}
                    {devices.length > 0 && <Switch checked={prefs.notifications.push} onChange={(v) => update({ notifications: { push: v } })} label={tx("Device push for all devices")} />}
                </div>
            </SettingRow>
            {note && (
                <div className="py-3">
                    <Alert tone="info">{note}</Alert>
                </div>
            )}
            {devices.length > 0 && (
                <div className="py-4 last:pb-0">
                    <p className="mb-2 text-xs font-medium text-fg-subtle">{tx("Devices receiving push")}</p>
                    <ul className="space-y-2">
                        {devices.map((d) => (
                            <li key={d.id} className="flex items-center gap-3 rounded-xl border border-line px-3 py-2">
                                {d.device?.type === "mobile" ? <Smartphone className="size-4 text-fg-subtle" aria-hidden /> : <Laptop className="size-4 text-fg-subtle" aria-hidden />}
                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-sm text-fg">{translateServer(d.device?.label) ?? tx("Unknown device")}</p>
                                    <p className="text-xs text-fg-subtle">{tx("Added")} {fmt.date(d.createdAt)}{d.lastSuccessAt ? tx(" · last delivered {{v0}}", { v0: fmt.relative(d.lastSuccessAt) }) : ""}</p>
                                </div>
                                <Button variant="ghost" size="xs" leftIcon={Trash2} onClick={() => removeDevice.run(d.id)} aria-label={tx("Remove {{v0}}", { v0: translateServer(d.device?.label) ?? tx("device") })}>
                                    {tx("Remove")}
                                </Button>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </>
    );
}
