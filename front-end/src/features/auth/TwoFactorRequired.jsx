import { useState } from "react";
import { motion } from "motion/react";
import { KeyRound, LogOut, ShieldAlert, ShieldCheck, Smartphone } from "lucide-react";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { Button } from "../../components/ui/index.js";
import { LogoMark } from "../../components/layout/Logo.jsx";
import { TwoFactorSetup } from "../settings/SecuritySettings.jsx";
import { tx } from "../../i18n/tx.js";

/**
 * Super admin accounts can do everything, so they must have two-step verification. Until it is on, this
 * screen replaces the app (the server refuses every other request with TWO_FACTOR_SETUP_REQUIRED).
 */
export function TwoFactorRequired() {
    const { user, logout } = useAuth();
    const [open, setOpen] = useState(false);
    return (
        <div className="relative grid min-h-dvh place-items-center overflow-hidden bg-[linear-gradient(150deg,var(--brand-night),var(--brand-deeper)_55%,#1b1468)] px-4 py-10">
            <div className="tech-grid pointer-events-none absolute inset-0 opacity-40" aria-hidden />
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }} className="relative w-full max-w-lg rounded-3xl border border-line bg-surface p-7 shadow-pop">
                <div className="flex items-center gap-3">
                    <LogoMark className="size-10" />
                    <span className="grid size-11 place-items-center rounded-2xl bg-warning-soft text-warning">
                        <ShieldAlert className="size-6" aria-hidden />
                    </span>
                </div>
                <h1 className="mt-5 text-2xl font-semibold tracking-tight text-fg">{tx("Turn on two-step verification")}</h1>
                <p className="mt-2 text-sm text-fg-muted">{tx("Hi {{v0}} — your super admin account can change everything in the store: money, stock, staff and backups. To protect it, two-step verification is required before you continue.", { v0: user?.firstName ?? "" })}</p>
                <ul className="mt-5 space-y-3 text-sm">
                    {[
                        [Smartphone, tx("Install an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, Authy…).")],
                        [ShieldCheck, tx("Scan the QR code and enter the 6-digit code it shows.")],
                        [KeyRound, tx("Save your recovery codes somewhere safe — they let you in if you lose your phone.")],
                    ].map(([Icon, text], i) => (
                        <li key={i} className="flex gap-3">
                            <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-ink">
                                <Icon className="size-4" aria-hidden />
                            </span>
                            <span className="pt-1 text-fg">{text}</span>
                        </li>
                    ))}
                </ul>
                <div className="mt-7 flex flex-wrap items-center justify-between gap-3">
                    <Button variant="ghost" leftIcon={LogOut} onClick={logout}>
                        {tx("Sign out")}
                    </Button>
                    <Button size="lg" leftIcon={ShieldCheck} onClick={() => setOpen(true)}>
                        {tx("Set up now")}
                    </Button>
                </div>
            </motion.div>
            <TwoFactorSetup open={open} onClose={() => setOpen(false)} holdUser />
        </div>
    );
}
