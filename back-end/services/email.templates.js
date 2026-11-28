import { env } from "../config/env.js";

const escape = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Fatxi Store brand colors, sampled from the logo.
const DEEP = "#0b4a14"; // forest green lettering
const GREEN = "#12801f"; // "STORE" pill / buttons
const LIME = "#7cc414"; // leaves / highlights
const TINT = "#f1f8ea"; // pale green background
const FONT = "-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif";

/** Small round badge icons (emoji render in every client, no images needed). */
const ICONS = { mail: "✉️", invite: "🤝", lock: "🔒", alert: "⚠️", bell: "🔔", hello: "👋" };

/**
 * The logo. A real image only when the app has a public https address (email clients fetch images
 * from the internet, so a localhost URL would show as broken); otherwise a styled wordmark.
 */
function brandHeader() {
    if (/^https:\/\//.test(env.appUrl)) {
        return `<img src="${escape(env.appUrl)}/brand/fatxi-logo-email.png" width="200" alt="${escape(env.appName)} — Wholesale and Retail" style="display:block;margin:0 auto;width:200px;max-width:70%;height:auto;border:0">`;
    }
    return `<div style="font-family:${FONT};text-align:center;line-height:1">
  <div style="font-size:30px;font-weight:900;font-style:italic;color:${DEEP};letter-spacing:-1px">FATXI</div>
  <div style="display:inline-block;margin-top:6px;background:${GREEN};color:#ffffff;border-radius:999px;padding:4px 18px;font-size:11px;font-weight:800;letter-spacing:5px">STORE</div>
  <div style="margin-top:8px;font-size:12px;font-style:italic;font-weight:600;color:${DEEP}">Wholesale and Retail</div>
</div>`;
}

/**
 * Shared HTML + text email layout in the Fatxi Store brand: centered card, logo, icon, heading,
 * one clear button, an info line (e.g. expiry) and small print. Modules use it for their own emails.
 * Passwords never go in emails.
 */
export function emailLayout({ heading, paragraphs, code, cta, note, info, icon = "bell" }) {
    const text = [
        heading,
        "",
        ...paragraphs,
        code ? `\n    ${code}\n` : "",
        cta ? `${cta.label}: ${cta.url}` : "",
        info ? `\n${info}` : "",
        note ? `\n${note}` : "",
        "",
        `— ${env.appName} · Wholesale and Retail`,
    ]
        .filter((l) => l !== undefined)
        .join("\n");

    const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:${TINT};font-family:${FONT};color:#1c2a1e">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${TINT}"><tr><td align="center" style="padding:32px 16px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
    <tr><td align="center" style="padding:0 0 22px">${brandHeader()}</td></tr>
    <tr><td style="background:#ffffff;border-radius:20px;border:1px solid #dcebd0;overflow:hidden">
      <div style="height:6px;background:${GREEN};background-image:linear-gradient(90deg,${DEEP},${GREEN},${LIME})"></div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:34px 32px 30px;text-align:center">
        <div style="width:60px;height:60px;line-height:60px;border-radius:30px;background:${TINT};border:1px solid #d3e8c2;font-size:28px;margin:0 auto 18px">${ICONS[icon] ?? ICONS.bell}</div>
        <h1 style="font-size:22px;line-height:30px;margin:0 0 14px;color:${DEEP};font-weight:800">${escape(heading)}</h1>
        ${paragraphs.map((p) => `<p style="font-size:15px;line-height:24px;color:#3d4a3f;margin:0 0 10px">${escape(p)}</p>`).join("")}
        ${code ? `<div style="display:inline-block;font-size:30px;letter-spacing:10px;font-weight:800;color:${DEEP};background:${TINT};border:1px dashed #b9dba0;border-radius:14px;padding:14px 22px;margin:18px 0 6px">${escape(code)}</div>` : ""}
        ${
            cta
                ? `<table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:24px auto 6px"><tr><td align="center" style="border-radius:12px;background:${GREEN}">
          <a href="${escape(cta.url)}" style="display:inline-block;padding:14px 34px;font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:12px">${escape(cta.label)}</a>
        </td></tr></table>`
                : ""
        }
        ${info ? `<p style="display:inline-block;margin:16px 0 0;padding:8px 14px;border-radius:999px;background:${TINT};color:${DEEP};font-size:13px;font-weight:600">⏱ ${escape(info)}</p>` : ""}
      </td></tr></table>
      ${
          cta
              ? `<div style="padding:18px 32px;border-top:1px solid #edf3e8;background:#fbfdf9;text-align:center">
        <p style="margin:0 0 6px;font-size:12px;color:#6b7a6d">Button not working? Copy and paste this link into your browser:</p>
        <p style="margin:0;font-size:12px;line-height:18px;word-break:break-all"><a href="${escape(cta.url)}" style="color:${GREEN}">${escape(cta.url)}</a></p>
      </div>`
              : ""
      }
    </td></tr>
    ${note ? `<tr><td align="center" style="padding:20px 24px 0;font-size:12px;line-height:18px;color:#6b7a6d;text-align:center">${escape(note)}</td></tr>` : ""}
    <tr><td align="center" style="padding:18px 24px 0;font-size:12px;color:#8a998c;text-align:center">
      <strong style="color:${DEEP}">${escape(env.appName)}</strong> · Wholesale and Retail<br>You received this email because of activity on your account.
    </td></tr>
  </table>
</td></tr></table></body></html>`;
    return { text, html };
}

const hours = (minutes) => Math.round(minutes / 60);
const IGNORE = "If you didn't request this, you can ignore this email — nothing will change and no account will be activated.";

export const templates = {
    /** Email verification link (sign-up, or a resend). The link opens a page that asks the user to confirm. */
    verifyEmail: (name, url, ttlMinutes, { resend = false } = {}) => ({
        subject: resend ? `Your new verification link — ${env.appName}` : `Verify your email — ${env.appName}`,
        ...emailLayout({
            heading: resend ? `Here's your new link, ${name}` : `Welcome to ${env.appName}, ${name}!`,
            paragraphs: [
                resend
                    ? "You asked for a new email verification link. Any earlier links no longer work."
                    : "Thanks for creating an account. Please confirm that this is your email address before you sign in.",
            ],
            cta: { label: "Verify my email", url },
            info: `Link expires in ${hours(ttlMinutes)} hours · works once`,
            icon: resend ? "mail" : "hello",
            note: IGNORE,
        }),
    }),
    /** Staff invitation (employee or admin). The link lets them choose their own password. */
    invitation: (name, role, inviterName, url, ttlMinutes) => ({
        subject: `You're invited to join ${env.appName} as ${role === "admin" ? "an administrator" : "an employee"}`,
        ...emailLayout({
            heading: `Hello ${name}, you've been invited`,
            paragraphs: [
                `${inviterName} created ${role === "admin" ? "an administrator" : "an employee"} account for you at ${env.appName}.`,
                "Accept the invitation to confirm your email address and choose your own password. You can sign in as soon as that's done.",
            ],
            cta: { label: "Accept invitation", url },
            info: `Invitation expires in ${Math.round(ttlMinutes / 1440)} days · works once`,
            icon: "invite",
            note: "If you weren't expecting this invitation, you can ignore it — the account stays inactive until the invitation is accepted.",
        }),
    }),
    /** Sent instead of revealing "email taken" when someone registers with an existing address. */
    accountExists: (name) => ({
        subject: `Someone tried to sign up with your email — ${env.appName}`,
        ...emailLayout({
            heading: `You already have an account, ${name}`,
            paragraphs: ["Someone just tried to create a new account with this email address. You don't need a second account — just sign in."],
            cta: { label: "Sign in", url: `${env.appUrl}/sign-in` },
            icon: "mail",
            note: "If this wasn't you, no action is needed. If you forgot your password, use “Forgot password?” on the sign-in page.",
        }),
    }),
    /** 6-digit code confirming a NEW address during an email change. */
    emailChangeCode: (name, code) => ({
        subject: `Confirm your new email — ${env.appName}`,
        ...emailLayout({
            heading: `Confirm your new email, ${name}`,
            paragraphs: ["Enter this code in the app to confirm your new email address."],
            code,
            info: "Code expires in 15 minutes",
            icon: "mail",
            note: IGNORE,
        }),
    }),
    newDeviceCode: (name, code, device) => ({
        subject: `Confirm it's you — ${env.appName}`,
        ...emailLayout({
            heading: `New sign-in, ${name}?`,
            paragraphs: [`Someone is signing in to your account from a device we don't recognise: ${device}. If it's you, enter this code in the app.`],
            code,
            info: "Code expires in 10 minutes",
            icon: "lock",
            note: "If this wasn't you, don't share the code — change your password right away. Your account stays locked to that device until the code is entered.",
        }),
    }),
    passwordReset: (code) => ({
        subject: `Your password reset code — ${env.appName}`,
        ...emailLayout({
            heading: "Reset your password",
            paragraphs: ["We received a request to reset the password for your account. Enter this code in the app."],
            code,
            info: "Code expires in 10 minutes",
            icon: "lock",
            note: "If you didn't request this, you can safely ignore this email. Your password won't change.",
        }),
    }),
    securityAlert: (title, body) => ({
        subject: `Security alert: ${title}`,
        ...emailLayout({
            heading: title,
            paragraphs: [body, "If this wasn't you, reset your password immediately and review your active sessions."],
            cta: { label: "Review security settings", url: `${env.appUrl}/settings/security` },
            icon: "alert",
        }),
    }),
    notification: (title, body, link) => ({
        subject: title,
        ...emailLayout({ heading: title, paragraphs: [body].filter(Boolean), cta: link ? { label: "Open", url: `${env.appUrl}${link}` } : undefined }),
    }),
};
