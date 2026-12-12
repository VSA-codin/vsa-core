/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Active hours ("idle only at night"): pure helpers, no timers, so they can be checked without Steam.

const { localParts } = require('./notify');

function toMinutes(hhmm) {
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(hhmm || ''));
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

// window: { from: "22:00", to: "07:00" } or null/undefined (= always). The window may cross midnight.
// "from" is included, "to" is excluded. The clock is the one of the time zone chosen in the panel (UTC until chosen).
function inWindow(window, ms, zone) {
    if (!window) return true;
    const from = toMinutes(window.from);
    const to = toMinutes(window.to);
    if (from === null || to === null || from === to) return true; // an invalid window never stops idling
    const now = localParts(ms, zone).minutes;
    return from < to ? now >= from && now < to : now >= from || now < to;
}

module.exports = { inWindow, toMinutes };
