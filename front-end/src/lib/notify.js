/** A short, soft two-note chime synthesised with Web Audio (no audio file to download). */
let ctx = null;
export function playChime() {
    try {
        ctx ??= new (window.AudioContext || window.webkitAudioContext)();
        if (ctx.state === "suspended") ctx.resume();
        const now = ctx.currentTime;
        [880, 1318.5].forEach((freq, i) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = "sine";
            osc.frequency.value = freq;
            const t = now + i * 0.09;
            gain.gain.setValueAtTime(0, t);
            gain.gain.linearRampToValueAtTime(0.06, t + 0.015);
            gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
            osc.connect(gain).connect(ctx.destination);
            osc.start(t);
            osc.stop(t + 0.5);
        });
    } catch {
        /* audio unavailable — ignore */
    }
}

/** Same rule as the server: is "now" inside the Do Not Disturb window? Handles windows that cross midnight. */
export function inQuietHours(prefs, now = new Date()) {
    const dnd = prefs?.notifications?.dnd;
    if (!dnd?.enabled) return false;
    const tz = prefs.timezone && prefs.timezone !== "auto" ? prefs.timezone : undefined;
    let hhmm;
    try {
        hhmm = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
    } catch {
        hhmm = now.toTimeString().slice(0, 5);
    }
    const { start = "22:00", end = "07:00" } = dnd;
    return start <= end ? hhmm >= start && hhmm < end : hhmm >= start || hhmm < end;
}
