import { motion } from "motion/react";
import { FileText, ShieldCheck } from "lucide-react";
import { APP } from "../../config/app.js";
import { useDocumentTitle } from "../../hooks/index.js";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { Alert, Badge } from "../../components/ui/index.js";
import { tx } from "../../i18n/tx.js";

/*
 * ⚠ TEMPLATE TEXT — NOT LEGAL ADVICE.
 * Every project built on the foundation must replace this text or have it reviewed by a qualified
 * legal professional (its product, data practices and jurisdictions) before launch, then set
 * APP.legal.reviewed = true in src/config/app.js. Until then both pages display a warning.
 */

const PRIVACY = [
    ["Information we collect", "We collect information you provide directly, such as your name, email address, phone number and anything else you choose to add to your profile. We also collect information automatically when you use the service, including IP address, browser and device type, and security events such as sign-ins."],
    ["How we use your information", "We use your information to provide, maintain and improve the service, to keep your account secure (for example, alerting you about new sign-ins), to send notifications you've opted into, and to respond to your requests."],
    ["Information sharing", "We do not sell or rent your personal information. We share it only with service providers who help us operate the service (such as email delivery), under confidentiality obligations, or when required by law."],
    ["Data security", "Passwords are hashed and never stored in plain text, sessions use secure http-only cookies, and sensitive actions are logged. No method of transmission or storage is completely secure, but we work to protect your information using industry-standard practices."],
    ["Your rights", "You can access and update your information in your profile and settings, download a copy of your data from Settings → Data, and permanently delete your account from Settings → Account."],
    ["Cookies", "We use only the cookies needed to run the service: authentication cookies that keep you signed in and a security token that protects forms from cross-site request forgery. We don't use advertising cookies."],
    ["Data retention", "Notifications are kept for 90 days and security logs for one year. When you delete your account, your profile, sessions, notifications and uploads are deleted."],
    ["Third-party services", "If you choose to sign in with Google, Google's privacy policy applies to the information they process. Links to third-party websites are not covered by this policy."],
    ["Children's privacy", "The service is not intended for children under 13, and we do not knowingly collect information from them."],
    ["Changes to this policy", "We may update this policy from time to time. We'll notify you of material changes in the app or by email, and update the date above."],
];

const TERMS = [
    ["Acceptance of terms", "By creating an account or using the service, you agree to these terms. If you don't agree, please don't use the service. We may update these terms; continued use after changes means you accept them."],
    ["Your account", "You're responsible for keeping your credentials confidential and for activity under your account. Provide accurate information, and tell us promptly about any unauthorized use. We recommend turning on two-factor authentication."],
    ["Acceptable use", "Don't use the service for anything unlawful, attempt to gain unauthorized access to systems or other accounts, interfere with the service's operation, or upload malicious content."],
    ["Intellectual property", "The service, including its design, code and trademarks, is owned by us or our licensors. You keep ownership of content you submit and grant us the rights needed to operate the service."],
    ["Suspension and termination", "We may suspend or terminate accounts that violate these terms. You can delete your account at any time from your settings."],
    ["Disclaimer of warranties", "The service is provided “as is” without warranties of any kind. We don't guarantee it will be uninterrupted or error-free."],
    ["Limitation of liability", "To the extent permitted by law, we're not liable for indirect, incidental or consequential damages arising from your use of the service."],
    ["Governing law", "These terms are governed by the laws of the jurisdiction where the operating company is established, without regard to conflict-of-law rules."],
];

function LegalDocument({ title, icon: Icon, sections, intro }) {
    title = tx(title);
    useDocumentTitle(title);
    const fmt = useFormat();
    return (
        <article className="mx-auto max-w-3xl">
            <motion.header initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mb-8">
                <span className="mb-4 grid size-12 place-items-center rounded-2xl bg-accent-soft text-accent-ink">
                    <Icon className="size-6" aria-hidden />
                </span>
                <h1 className="text-3xl font-semibold tracking-tight text-fg sm:text-4xl">{title}</h1>
                <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-fg-muted">
                    {tx("Last updated")} {fmt.date(`${APP.legal.lastUpdated}T12:00:00Z`)}
                    {!APP.legal.reviewed && <Badge tone="danger">{tx("Template")}</Badge>}
                </p>
            </motion.header>
            {!APP.legal.reviewed && (
                <Alert tone="danger" title={tx("Template — not legal advice")} className="mb-8">
                    {tx("This text is a template. A qualified legal professional must review or replace it for this store, its data practices and its jurisdiction before launch.")}
                </Alert>
            )}
            <div className="card p-6 sm:p-10">
                <p className="leading-relaxed text-fg-muted">{intro}</p>
                <nav aria-label={tx("Contents")} className="my-8 rounded-xl bg-surface-2 p-4">
                    <p className="mb-2 text-xs font-semibold tracking-wider text-fg-subtle uppercase">{tx("Contents")}</p>
                    <ol className="grid list-inside list-decimal gap-1 text-sm sm:grid-cols-2">
                        {sections.map(([h], i) => (
                            <li key={h}>
                                <a href={`#s${i + 1}`} className="text-accent-ink hover:underline">
                                    {tx(h)}
                                </a>
                            </li>
                        ))}
                    </ol>
                </nav>
                {sections.map(([h, body], i) => (
                    <section key={h} id={`s${i + 1}`} className="scroll-mt-24 border-t border-line py-6 first-of-type:border-0">
                        <h2 className="text-lg font-semibold text-fg">
                            {i + 1}. {tx(h)}
                        </h2>
                        <p className="mt-2 leading-relaxed text-fg-muted">{tx(body)}</p>
                    </section>
                ))}
                <section className="border-t border-line pt-6">
                    <h2 className="text-lg font-semibold text-fg">{tx("Contact us")}</h2>
                    <p className="mt-2 leading-relaxed text-fg-muted">
                        {APP.contact.email ? (
                            <>
                                {tx("Questions? Contact us at")}{" "}
                                <a href={`mailto:${APP.contact.email}`} className="text-accent-ink hover:underline">
                                    {APP.contact.email}
                                </a>
                                .
                            </>
                        ) : (
                            tx("Questions? Contact {{company}}.", { company: APP.legal.company })
                        )}
                    </p>
                </section>
            </div>
        </article>
    );
}

export function PrivacyPolicy() {
    return <LegalDocument title="Privacy Policy" icon={ShieldCheck} sections={PRIVACY} intro={tx("This policy explains how {{company}} (“we”) collects, uses and protects your personal information when you use {{app}}.", { company: APP.legal.company, app: APP.name })} />;
}

export function TermsOfUse() {
    return <LegalDocument title="Terms of Use" icon={FileText} sections={TERMS} intro={tx("These terms govern your use of {{app}}. Please read them carefully.", { app: APP.name })} />;
}
