import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { CheckCircle2, KeyRound, LinkIcon, MailCheck, MailWarning } from "lucide-react";
import { api } from "../../lib/api.js";
import { useAction, useCountdown, useDocumentTitle } from "../../hooks/index.js";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Alert, Button, Field, PasswordInput, PasswordStrength, Spinner } from "../../components/ui/index.js";
import { AuthHeading } from "./AuthLayout.jsx";
import { tx } from "../../i18n/tx.js";

/**
 * Email verification is required before any sign-in. Verification links open /verify-email, which
 * only verifies when the user presses the button (link scanners that "open" emails can't verify).
 * Staff invitations open /accept-invite, where the invitee chooses their own password.
 */

/** "Send a new link" button with a cooldown; the server answers the same way for every email. */
export function ResendVerification({ email, label = "Send a new verification link", variant = "secondary", fullWidth = true }) {
    const toast = useToast();
    const [cooldown, setCooldown] = useCountdown();
    const resend = useAction(async () => {
        const d = await api.post("/auth/verify-email/resend", { email });
        toast.success(tx("Check your inbox"), d.message);
        setCooldown(60);
    });
    return (
        <Button variant={variant} fullWidth={fullWidth} onClick={() => resend.run()} loading={resend.loading} disabled={!email || cooldown > 0}>
            {cooldown > 0 ? tx("Send again in {{v0}}s", { v0: cooldown }) : label}
        </Button>
    );
}

/** Shown after sign-up (and on demand): the account can't be used until the email is verified. */
export function CheckInbox({ email }) {
    return (
        <div>
            <AuthHeading center icon={MailCheck} title={tx("Check your inbox")} subtitle={tx("We sent a verification link to")} />
            <p className="-mt-5 mb-6 text-center text-sm font-semibold break-all text-fg">{email}</p>
            <ol className="mb-6 space-y-2.5 rounded-xl border border-line bg-surface-2/60 p-4 text-sm text-fg-muted">
                {["Open the email from Fatxi Store.", "Press “Verify my email”.", "Come back and sign in."].map((s, i) => (
                    <li key={s} className="flex items-center gap-3">
                        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent text-xs font-bold text-accent-fg">{i + 1}</span>
                        {s}
                    </li>
                ))}
            </ol>
            <p className="mb-4 text-center text-xs text-fg-subtle">{tx("The link expires in 24 hours. Can't find it? Check your spam folder.")}</p>
            <div className="space-y-3">
                <ResendVerification email={email} />
                <Button variant="ghost" fullWidth to={`/sign-in?email=${encodeURIComponent(email)}`}>
                    {tx("Back to sign in")}
                </Button>
            </div>
        </div>
    );
}

const linkFromUrl = (params) => ({ userId: params.get("u") ?? "", token: params.get("t") ?? "" });
const looksValid = ({ userId, token }) => /^[a-f0-9]{24}$/i.test(userId) && token.length >= 20;

export function VerifyEmailPage() {
    useDocumentTitle(tx("Verify your email"));
    const [params] = useSearchParams();
    const link = linkFromUrl(params);
    const [email, setEmail] = useState("");
    const verify = useAction(async () => {
        const d = await api.post("/auth/verify-email", link);
        setEmail(d.email);
        return d;
    });

    if (!looksValid(link)) return <BrokenLink kind="verification" />;
    if (email) {
        return (
            <div>
                <AuthHeading center tone="success" icon={CheckCircle2} title={tx("Email verified")} subtitle={tx("{{v0}} is confirmed. Your account is active — you can sign in now.", { v0: email })} />
                <Button size="lg" fullWidth to={`/sign-in?email=${encodeURIComponent(email)}`}>
                    {tx("Sign in")}
                </Button>
            </div>
        );
    }
    return (
        <div>
            <AuthHeading center icon={MailCheck} title={tx("Verify your email")} subtitle={tx("Press the button to confirm this is your email address and activate your Fatxi Store account.")} />
            {verify.error && (
                <Alert tone="danger" className="mb-4" title={tx("This link doesn't work")}>
                    {verify.error.message}
                </Alert>
            )}
            <Button size="lg" fullWidth loading={verify.loading} onClick={() => verify.run()}>
                {tx("Verify my email")}
            </Button>
            {verify.error && (
                <p className="mt-6 text-center text-sm text-fg-muted">
                    {tx("Need a new link? Try to")} <Link to="/sign-in" className="font-semibold text-accent-ink hover:underline">{tx("sign in")}</Link> {tx("and choose “send a new link”.")}
                </p>
            )}
        </div>
    );
}

export function AcceptInvitePage() {
    useDocumentTitle(tx("Accept invitation"));
    const [params] = useSearchParams();
    const navigate = useNavigate();
    const toast = useToast();
    const link = linkFromUrl(params);
    const valid = looksValid(link);
    const [invite, setInvite] = useState(null); // { firstName, email, role } | { error }
    const [password, setPassword] = useState("");
    const [confirm, setConfirm] = useState("");

    useEffect(() => {
        if (!valid) return;
        let live = true;
        api.post("/auth/invitation/check", link)
            .then((d) => live && setInvite(d))
            .catch((error) => live && setInvite({ error }));
        return () => {
            live = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [valid, link.userId, link.token]);

    const accept = useAction(async () => {
        const d = await api.post("/auth/invitation/accept", { ...link, password });
        toast.success(tx("You're all set"), tx("Your email is verified. Sign in with your new password."));
        navigate(`/sign-in?email=${encodeURIComponent(d.email)}`, { replace: true });
    });

    if (!valid || invite?.error) return <BrokenLink kind="invitation" message={invite?.error?.message} />;
    if (!invite)
        return (
            <div className="grid h-60 place-items-center">
                <Spinner />
            </div>
        );
    const mismatch = confirm && confirm !== password;
    return (
        <form
            noValidate
            onSubmit={(e) => {
                e.preventDefault();
                if (!mismatch) accept.run();
            }}
        >
            <AuthHeading icon={KeyRound} title={tx("Welcome, {{v0}}", { v0: invite.firstName })} subtitle={tx("You've been invited to Fatxi Store as {{v0}}. Choose a password for {{v1}}.", { v0: invite.role === "admin" ? "an administrator" : "an employee", v1: invite.email })} />
            {accept.error && !Object.keys(accept.fieldErrors).length && (
                <Alert tone="danger" className="mb-4">
                    {accept.error.message}
                </Alert>
            )}
            <div className="space-y-4">
                <Field label={tx("New password")} error={accept.fieldErrors.password}>
                    <PasswordInput autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
                </Field>
                <PasswordStrength value={password} />
                <Field label={tx("Confirm password")} error={mismatch ? tx("Passwords don't match") : undefined}>
                    <PasswordInput autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                </Field>
                <Button type="submit" size="lg" fullWidth loading={accept.loading} disabled={!password || password !== confirm}>
                    {tx("Activate my account")}
                </Button>
            </div>
        </form>
    );
}

function BrokenLink({ kind, message }) {
    return (
        <div>
            <AuthHeading center tone="warning" icon={kind === "invitation" ? LinkIcon : MailWarning} title={tx("This link doesn't work")} subtitle={message || tx("It may have expired, been used already, or been copied incompletely.")} />
            <p className="mb-6 text-center text-sm text-fg-muted">
                {kind === "invitation" ? tx("Ask the administrator who invited you to send a new invitation.") : tx("Sign in with your email and password to request a new verification link.")}
            </p>
            <Button fullWidth to="/sign-in">
                {tx("Go to sign in")}
            </Button>
        </div>
    );
}
