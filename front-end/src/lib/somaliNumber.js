/**
 * Any number → Somali words, e.g. "89.02" → "Siddeetan iyo sagaal dhibic eber laba".
 * Works on the digits as text, so nothing is rounded and there is no largest number.
 * After "dhibic", leading zeros are read one by one and the rest as a number; zeros at the end
 * add nothing (559.90 = 559.9 = "… dhibic sagaal").
 * Accepts whole numbers, decimals, negatives, 1,000 separators, 1.5e-7, 25% and 3/4.
 */
const ONES = ["", "kow", "laba", "saddex", "afar", "shan", "lix", "toddoba", "siddeed", "sagaal"];
const TENS = ["", "toban", "labaatan", "soddon", "afartan", "konton", "lixdan", "toddobaatan", "siddeetan", "sagaashan"];
const SCALES = ["", "kun", "milyan", "bilyan"]; // then tirilyan, repeated for every further 12 digits
const AND = " iyo ";

const underThousand = (group) => {
    const [h, t, o] = [...group].map(Number);
    return [h && (h === 1 ? "boqol" : `${ONES[h]} boqol`), TENS[t], ONES[o]].filter(Boolean).join(AND);
};

function wholeWords(digits) {
    const padded = digits.padStart(Math.ceil(digits.length / 12) * 12, "0");
    const parts = [];
    for (let at = 0; at < padded.length; at += 12) {
        const trillions = " tirilyan".repeat((padded.length - at) / 12 - 1);
        const chunk = [];
        for (let i = 0; i < 4; i++) {
            const group = padded.slice(at + i * 3, at + i * 3 + 3);
            if (group === "000") continue;
            const scale = SCALES[3 - i];
            if (group !== "001" || !scale) chunk.push(`${underThousand(group)} ${scale}`.trim());
            else chunk.push(scale === "kun" ? "kun" : `hal ${scale}`);
        }
        if (!chunk.length) continue;
        const words = chunk.join(AND);
        parts.push((trillions && words === "kow" ? "hal" : words) + trillions);
    }
    return parts.join(AND) || "eber";
}

/** A lone 1 in a fraction is "hal", not "kow" (559.01 = "… dhibic eber hal"). */
const fractionWords = (digits) => wholeWords(digits).replace(/^kow$/, "hal");

/** "X meelood Y": X parts out of Y. */
const partsOf = (top, bottom) => `${fractionWords(top)} meelood ${wholeWords(bottom).replace(/^hal /, "")}`;

function decimalWords(text) {
    const m = /^(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(text);
    if (!m || !(m[1] || m[2])) return "";
    let whole = m[1];
    let fraction = m[2] ?? "";
    const exponent = Number(m[3] ?? 0);
    if (exponent > 0) {
        fraction = fraction.padEnd(exponent, "0");
        whole += fraction.slice(0, exponent);
        fraction = fraction.slice(exponent);
    } else if (exponent < 0) {
        whole = whole.padStart(-exponent, "0");
        fraction = whole.slice(whole.length + exponent) + fraction;
        whole = whole.slice(0, whole.length + exponent);
    }
    const end = fraction.search(/0*$/);
    if (end === 0) return wholeWords(whole);
    const zeros = fraction.search(/[1-9]/);
    return `${wholeWords(whole)} dhibic ${"eber ".repeat(zeros)}${fractionWords(fraction.slice(zeros, end))}`;
}

/** Returns "" when the text isn't a number. */
export function somaliNumber(value) {
    let text = String(value ?? "").trim().replace(/[\s,]/g, "").replace("−", "-");
    const negative = text.startsWith("-");
    text = text.replace(/^[+-]/, "");
    const percent = text.endsWith("%");
    if (percent) text = text.slice(0, -1);
    const ratio = /^(\d+)\/(\d*[1-9]\d*)$/.exec(text);
    const words = ratio ? partsOf(ratio[1], ratio[2]) : decimalWords(text);
    if (!words) return "";
    const all = `${negative ? "taban " : ""}${percent ? "boqolkiiba " : ""}${words}`;
    return all[0].toUpperCase() + all.slice(1);
}
