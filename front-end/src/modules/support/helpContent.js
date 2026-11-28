import { KeyRound, MailQuestion, MonitorSmartphone, ShieldCheck } from "lucide-react";
import { translated } from "../../i18n/tx.js";

/** Help Center content. Edit freely per project — it's plain data. */
export const FAQ = translated([
    {
        q: "How do I reset my password?",
        a: "On the sign-in page, choose “Forgot password?”, enter your email and we'll send a 6-digit code that's valid for 10 minutes. Enter it, then choose a new password. For your security, every device is signed out after a reset.",
    },
    {
        q: "I can't sign in. What should I check?",
        a: "Make sure the email is correct and Caps Lock is off. After 5 wrong passwords, sign-in is paused for 15 minutes to protect your account — you can reset your password at any time. If you use two-factor authentication and lost your phone, use one of your recovery codes.",
    },
    {
        q: "How do I update my profile?",
        a: "Open the menu under your avatar (top right) and choose “My profile”, then “Edit profile”. You can change your name, username, bio, contact details, cover and profile picture.",
    },
    {
        q: "How is my data protected?",
        a: "Passwords are hashed with bcrypt and never stored in plain text. Sessions use secure, http-only cookies that rotate automatically, and you can sign out any device from Settings → Security. Two-factor authentication adds a second layer, and sensitive actions are recorded in your activity log.",
    },
    {
        q: "I didn't receive a verification or reset code.",
        a: "Codes usually arrive within a minute. Check your spam or junk folder and make sure you entered the right address. You can request a new code after 60 seconds.",
    },
    {
        q: "Can I use my account on several devices?",
        a: "Yes. Every device gets its own session. You can see them all — and sign any of them out — in Settings → Security → Active sessions.",
    },
    {
        q: "How do I turn on device notifications?",
        a: "Go to Settings → Notifications and choose “Enable on this device”. Your browser will ask for permission. On iPhone and iPad, first add the app to your Home Screen.",
    },
    {
        q: "How do I download or delete my data?",
        a: "Settings → Data & integrations lets you download a JSON copy of your data. Settings → Account → Delete account permanently removes your account.",
    },
], ["q", "a"]);

export const COMMON_ISSUES = translated([
    { icon: KeyRound, title: "Can't sign in", text: "Reset your password or use a recovery code.", to: "/forgot-password", cta: "Reset password" },
    { icon: MailQuestion, title: "Missing emails", text: "Check spam, then request a new code.", to: "/settings/account", cta: "Email settings", auth: true },
    { icon: ShieldCheck, title: "Secure my account", text: "Turn on two-factor and review sessions.", to: "/settings/security", cta: "Security settings", auth: true },
    { icon: MonitorSmartphone, title: "Unknown device", text: "Sign out devices you don't recognize.", to: "/settings/security", cta: "Review devices", auth: true },
], ["title", "text", "cta"]);
