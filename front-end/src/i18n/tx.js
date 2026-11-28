import i18n from "./index.js";

/**
 * tx("English text", { vars }) — translate a piece of interface text by its English wording.
 * Used across screens whose text is written inline. The Somali wording lives in
 * locales/so/ui.json (English sentence → Somali); anything missing there shows in English.
 * Interpolation uses {{name}} like the rest of i18next. The app re-renders on language change
 * (see Root in App.jsx), so a plain function is enough here.
 */
export function tx(text, vars) {
    if (typeof text !== "string" || !text) return text;
    return i18n.t(text, { ns: "ui", keySeparator: false, nsSeparator: false, defaultValue: text, ...vars });
}

const translateValue = (v, fields) => {
    if (typeof v === "string") return tx(v);
    if (!v || typeof v !== "object") return v;
    let out = v;
    for (const f of fields) if (typeof v[f] === "string") out = { ...out, [f]: tx(v[f]) };
    return out;
};

/**
 * Label tables defined at module level (e.g. { SALE: "Sold" } or [{ value, label }]) — translated each
 * time they are read, so they follow the current language. Use like the plain object/array.
 * `field` may be one property name or a list (e.g. ["title", "text"]).
 */
export function translated(table, field = "label") {
    const fields = Array.isArray(field) ? field : [field];
    return new Proxy(table, {
        get(target, key, receiver) {
            const v = Reflect.get(target, key, receiver);
            return typeof key === "symbol" || (Array.isArray(target) && !/^\d+$/.test(key)) ? v : translateValue(v, fields);
        },
    });
}
