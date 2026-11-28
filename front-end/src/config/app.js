/**
 * App-level configuration: product identity, public contact details and legal entity.
 *
 * Only public information belongs in front-end code — never secrets or API keys.
 */
export const APP = {
    name: "Fatxi Store",
    tagline: "Wholesale and Retail",
    /** Brand logo (trimmed + compressed from the original artwork; transparent, made for light surfaces). */
    logo: "/brand/fatxi-logo.webp",
    /** Public contact details. Empty values are hidden wherever they'd appear. */
    contact: {
        email: "", // e.g. "hello@example.com"
        phone: "",
        hours: "",
        statusPage: "",
    },
    legal: {
        company: "Fatxi Store",
        lastUpdated: "2026-11-20",
        /**
         * The Privacy Policy and Terms of Use are TEMPLATES. Set to true only after a qualified
         * legal professional has reviewed the text for this product. While false, both pages
         * show a "Template — not legal advice" warning to every visitor.
         */
        reviewed: false,
    },
};
