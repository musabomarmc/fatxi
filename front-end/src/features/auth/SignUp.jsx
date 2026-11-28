import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { useTranslation } from "react-i18next";
import { Mail } from "lucide-react";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useConfig } from "../../providers/ConfigProvider.jsx";
import { useAction, useDocumentTitle } from "../../hooks/index.js";
import { meetsPasswordRules } from "../../lib/password.js";
import { safeRedirect } from "../../lib/utils.js";
import { Alert, Button, Checkbox, Field, Input, PasswordInput, PasswordStrength } from "../../components/ui/index.js";
import { AuthHeading } from "./AuthLayout.jsx";
import { CheckInbox } from "./EmailVerification.jsx";
import { GoogleButton } from "./GoogleButton.jsx";
import { tx } from "../../i18n/tx.js";

export default function SignUp() {
    const { t } = useTranslation();
    useDocumentTitle(t("auth.signUp"));
    const { register, loginWithGoogle } = useAuth();
    const navigate = useNavigate();
    const [params] = useSearchParams();
    const next = safeRedirect(params.get("next"));
    const [form, setForm] = useState({ firstName: "", lastName: "", email: "", password: "", acceptTerms: false });
    const set = (k) => (e) => setForm({ ...form, [k]: e?.target ? e.target.value : e });

    const [sentTo, setSentTo] = useState(null);
    const submit = useAction(async () => {
        const data = await register(form);
        setSentTo(data.email);
    });
    const google = useAction(async (credential) => {
        const data = await loginWithGoogle(credential);
        if (data.twoFactorRequired) navigate("/sign-in");
        else navigate(next, { replace: true });
    });
    const err = submit.fieldErrors;
    const { feature } = useConfig();
    const generalError = (submit.error && !Object.keys(err).length && submit.error) || google.error;
    const valid = form.firstName.trim() && form.lastName.trim() && /\S+@\S+\.\S+/.test(form.email) && meetsPasswordRules(form.password) && form.acceptTerms;

    if (sentTo) return <CheckInbox email={sentTo} />;
    if (!feature("registration")) {
        return (
            <div>
                <AuthHeading title={tx("Sign-ups are closed")} subtitle={tx("New accounts can't be created right now. If you already have an account, sign in.")} />
                <Link to="/sign-in" className="font-semibold text-accent-ink hover:underline">
                    {t("auth.signIn")}
                </Link>
            </div>
        );
    }

    return (
        <div>
            <AuthHeading title={t("auth.createAccount")} subtitle={t("auth.signUpSubtitle")} />
            <GoogleButton onCredential={google.run} text="signup_with" />
            <form
                noValidate
                onSubmit={(e) => {
                    e.preventDefault();
                    submit.run();
                }}
                className="space-y-4"
            >
                <AnimatePresence>
                    {generalError && (
                        <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
                            <Alert tone="danger">{generalError.message}</Alert>
                        </motion.div>
                    )}
                </AnimatePresence>
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label={t("auth.firstName")} error={err.firstName}>
                        <Input autoComplete="given-name" value={form.firstName} onChange={set("firstName")} maxLength={60} autoFocus />
                    </Field>
                    <Field label={t("auth.lastName")} error={err.lastName}>
                        <Input autoComplete="family-name" value={form.lastName} onChange={set("lastName")} maxLength={60} />
                    </Field>
                </div>
                <Field label={t("auth.email")} error={err.email}>
                    <Input type="email" autoComplete="email" leftIcon={Mail} placeholder="you@company.com" value={form.email} onChange={set("email")} />
                </Field>
                <Field label={t("auth.password")} error={err.password}>
                    <PasswordInput autoComplete="new-password" value={form.password} onChange={set("password")} />
                </Field>
                <PasswordStrength value={form.password} />
                <Checkbox
                    checked={form.acceptTerms}
                    onChange={set("acceptTerms")}
                    aria-invalid={err.acceptTerms ? true : undefined}
                    label={
                        <>
                            {tx("I agree to the")}{" "}
                            <Link to="/terms-of-use" className="font-medium text-accent-ink hover:underline">
                                {tx("Terms of Use")}
                            </Link>{" "}
                            {tx("and")}{" "}
                            <Link to="/privacy-policy" className="font-medium text-accent-ink hover:underline">
                                {tx("Privacy Policy")}
                            </Link>
                        </>
                    }
                />
                {err.acceptTerms && <p className="text-xs font-medium text-danger">{err.acceptTerms}</p>}
                <Button type="submit" size="lg" fullWidth loading={submit.loading} disabled={!valid}>
                    {t("auth.signUp")}
                </Button>
            </form>
            <p className="mt-8 text-center text-sm text-fg-muted">
                {t("auth.haveAccount")}{" "}
                <Link to="/sign-in" className="font-semibold text-accent-ink hover:underline">
                    {t("auth.signIn")}
                </Link>
            </p>
        </div>
    );
}
