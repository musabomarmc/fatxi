import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { motion } from "motion/react";
import { ArrowRight, CheckCircle2, Clock, ExternalLink, LifeBuoy, Mail, Phone, Search, Send } from "lucide-react";
import { api } from "../../lib/api.js";
import { useAction, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { APP } from "../../config/app.js";
import { Alert, Button, Card, CardHeader, Collapsible, EmptyState, Field, Input, Select, Textarea } from "../../components/ui/index.js";
import { COMMON_ISSUES, FAQ } from "./helpContent.js";
import { tx } from "../../i18n/tx.js";

/** Help Center — works signed in (inside the app shell) and signed out (public layout). */
export default function HelpCenter() {
    useDocumentTitle(tx("Help & Support"));
    const { status } = useAuth();
    const signedIn = status === "authenticated";
    const [params] = useSearchParams();
    const [query, setQuery] = useState(() => params.get("q") ?? "");
    const { hash } = useLocation();

    useEffect(() => {
        if (hash === "#contact") document.getElementById("contact")?.scrollIntoView({ behavior: "smooth" });
    }, [hash]);

    const faq = useMemo(() => {
        const q = query.trim().toLowerCase();
        return q ? FAQ.filter((f) => `${f.q} ${f.a}`.toLowerCase().includes(q)) : FAQ;
    }, [query]);

    const channels = [
        APP.contact.email && { icon: Mail, label: tx("Email"), value: APP.contact.email, href: `mailto:${APP.contact.email}` },
        APP.contact.phone && { icon: Phone, label: tx("Phone"), value: APP.contact.phone, href: `tel:${APP.contact.phone.replace(/\s/g, "")}` },
        APP.contact.hours && { icon: Clock, label: tx("Hours"), value: APP.contact.hours },
        APP.contact.statusPage && { icon: ExternalLink, label: tx("Status page"), value: "View service status", href: APP.contact.statusPage },
    ].filter(Boolean);

    return (
        <div className="space-y-8">
            <section className="relative overflow-hidden rounded-[20px] border border-line bg-surface px-6 py-10 text-center shadow-card sm:py-14">
                <div className="relative mx-auto max-w-xl">
                    <span className="mx-auto mb-4 grid size-12 place-items-center rounded-2xl bg-accent-soft text-accent-ink">
                        <LifeBuoy className="size-6" aria-hidden />
                    </span>
                    <h1 className="text-3xl font-semibold tracking-tight text-fg sm:text-4xl">{tx("How can we help?")}</h1>
                    <p className="mt-2 text-fg-muted">{tx("Search common questions or send us a message.")}</p>
                    <div className="mt-6">
                        <Input leftIcon={Search} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tx("Search help articles…")} aria-label={tx("Search help")} className="h-12 text-base" />
                    </div>
                </div>
            </section>

            {!query && (
                <section aria-labelledby="issues-h">
                    <h2 id="issues-h" className="mb-4 text-lg font-semibold text-fg">
                        {tx("Common issues")}
                    </h2>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        {COMMON_ISSUES.filter((i) => !i.auth || signedIn).map((i, idx) => (
                            <motion.div key={i.title} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: idx * 0.05 }}>
                                <Card as={Link} to={i.to} interactive className="group block h-full p-5" data-no-underline>
                                    <span className="grid size-10 place-items-center rounded-xl bg-accent-soft text-accent-ink transition-transform group-hover:scale-110">
                                        <i.icon className="size-5" aria-hidden />
                                    </span>
                                    <p className="mt-4 font-semibold text-fg">{i.title}</p>
                                    <p className="mt-1 text-sm text-fg-muted">{i.text}</p>
                                    <p className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-accent-ink">
                                        {i.cta} <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-1" aria-hidden />
                                    </p>
                                </Card>
                            </motion.div>
                        ))}
                    </div>
                </section>
            )}

            <div className="grid gap-6 lg:grid-cols-5">
                <Card className="lg:col-span-3">
                    <CardHeader title={tx("Frequently asked questions")} description={query ? tx("{{v0}} result{{v1}} for “{{v2}}”", { v0: faq.length, v1: faq.length === 1 ? "" : "s", v2: query }) : undefined} />
                    <div className="px-5">
                        {faq.length ? (
                            faq.map((f, i) => (
                                <Collapsible key={f.q} title={f.q} defaultOpen={Boolean(query) && i === 0}>
                                    {f.a}
                                </Collapsible>
                            ))
                        ) : (
                            <EmptyState compact icon={Search} title={tx("No matching answers")} description={tx("Try other words, or send us a message — we're happy to help.")} />
                        )}
                    </div>
                </Card>
                <div className="space-y-6 lg:col-span-2">
                    <ContactForm />
                    {channels.length > 0 && (
                        <Card>
                            <CardHeader title={tx("Other ways to reach us")} />
                            <ul className="divide-y divide-line">
                                {channels.map((c) => (
                                    <li key={c.label} className="flex items-center gap-3 px-5 py-3 text-sm">
                                        <c.icon className="size-4 text-fg-subtle" aria-hidden />
                                        <span className="w-20 text-fg-muted">{c.label}</span>
                                        {c.href ? (
                                            <a href={c.href} className="font-medium text-accent-ink hover:underline" {...(c.href.startsWith("http") ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
                                                {c.value}
                                            </a>
                                        ) : (
                                            <span className="text-fg">{c.value}</span>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        </Card>
                    )}
                </div>
            </div>
        </div>
    );
}

function ContactForm() {
    const { user } = useAuth();
    const empty = { name: user?.fullName ?? "", email: user?.email ?? "", subject: "", category: "technical", message: "", website: "" };
    const [form, setForm] = useState(empty);
    const [sent, setSent] = useState(false);
    const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
    const submit = useAction(async () => {
        await api.post("/support/tickets", form);
        setSent(true);
        setForm(empty);
    });
    const err = submit.fieldErrors;

    return (
        <Card id="contact" className="scroll-mt-24">
            <CardHeader title={tx("Contact support")} description={tx("We usually reply within one business day.")} icon={Send} />
            {sent ? (
                <motion.div initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} className="flex flex-col items-center px-6 py-10 text-center">
                    <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 400, damping: 15, delay: 0.1 }} className="grid size-14 place-items-center rounded-full bg-success-soft text-success">
                        <CheckCircle2 className="size-7" aria-hidden />
                    </motion.span>
                    <p className="mt-4 font-semibold text-fg" role="status">
                        {tx("Message sent")}
                    </p>
                    <p className="mt-1 text-sm text-fg-muted">{tx("Thanks — we'll get back to you by email.")}</p>
                    <Button variant="secondary" size="sm" className="mt-5" onClick={() => setSent(false)}>
                        {tx("Send another message")}
                    </Button>
                </motion.div>
            ) : (
                <form
                    noValidate
                    className="space-y-4 p-5"
                    onSubmit={(e) => {
                        e.preventDefault();
                        submit.run();
                    }}
                >
                    {submit.error && !Object.keys(err).length && <Alert tone="danger">{submit.error.message}</Alert>}
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                        <Field label={tx("Name")} error={err.name} optional>
                            <Input value={form.name} onChange={set("name")} autoComplete="name" maxLength={120} />
                        </Field>
                        <Field label={tx("Email")} error={err.email}>
                            <Input type="email" value={form.email} onChange={set("email")} autoComplete="email" maxLength={200} />
                        </Field>
                    </div>
                    <Field label={tx("Topic")}>
                        <Select
                            value={form.category}
                            onChange={set("category")}
                            options={[
                                { value: "account", label: tx("Account & sign-in") },
                                { value: "technical", label: tx("Technical problem") },
                                { value: "billing", label: tx("Billing") },
                                { value: "feedback", label: tx("Feedback") },
                                { value: "other", label: tx("Something else") },
                            ]}
                        />
                    </Field>
                    <Field label={tx("Subject")} error={err.subject}>
                        <Input value={form.subject} onChange={set("subject")} maxLength={160} />
                    </Field>
                    <Field label={tx("Message")} error={err.message}>
                        <Textarea value={form.message} onChange={set("message")} rows={5} maxLength={5000} placeholder={tx("What happened, and what did you expect?")} />
                    </Field>
                    {/* Honeypot — hidden from people and assistive tech; bots fill it and get rejected. */}
                    <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
                        <label>
                            {tx("Website")} <input tabIndex={-1} autoComplete="off" value={form.website} onChange={set("website")} />
                        </label>
                    </div>
                    <Button type="submit" fullWidth loading={submit.loading} disabled={!form.email || form.subject.trim().length < 3 || form.message.trim().length < 10} leftIcon={Send}>
                        {tx("Send message")}
                    </Button>
                </form>
            )}
        </Card>
    );
}
