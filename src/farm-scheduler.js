/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Farm scheduler (spec 13.2): which games are played now, which wait, and WHY. Pure: no I/O, no clock except the one you pass.
// Rules (each is a choice made here, not something checked against Steam):
//  - only games with a known number of drops left (> 0) are candidates; games whose drops text was not understood are listed as "unknown", never played as if they had drops;
//  - a game you excluded (globally or for this account) is never played; a game you do not own (when ownership is known) is never played;
//  - your manual priority list comes first, in the order you gave it; the rest goes by recorded hours (most first, as before), then app id;
//  - Balanced plays up to `simultaneous` games (Steam's own ceiling is 32); Low Resource plays at most LOW_LIMIT, whatever `simultaneous` says;
//  - the scheduler never asks Steam for more: it only chooses from a reading that already exists. "Check now" is limited (createCheckLimiter) so it cannot
//    be used to read the badge page more often than the recheck interval and a small hourly cap allow.

const STEAM_MAX = 32;
const LOW_LIMIT = 8;
const MODES = Object.freeze(['balanced', 'lowResource']);

function limitFor(mode, simultaneous) {
    const cfg = Number.isInteger(simultaneous) && simultaneous > 0 ? Math.min(simultaneous, STEAM_MAX) : STEAM_MAX;
    return mode === 'lowResource' ? Math.min(cfg, LOW_LIMIT) : cfg;
}

// badges: rows from badges.parseBadgesPage ({ appid, dropsRemaining (integer or null/undefined when not understood), hours }).
// -> { active: [appid], queue: [{ appid, state: 'active'|'waiting'|'excluded'|'not-owned'|'unknown'|'done', reason, dropsRemaining, hours }], limit, mode }
function plan(badges, { owned = null, excluded = [], priority = [], mode = 'balanced', simultaneous = STEAM_MAX } = {}) {
    if (!MODES.includes(mode)) throw new Error('unknown farm mode "' + mode + '"');
    const skip = new Set(excluded); const ownedSet = owned ? new Set(owned) : null;
    const rank = new Map(); (Array.isArray(priority) ? priority : []).forEach((id, i) => { if (!rank.has(id)) rank.set(id, i + 1); });
    const limit = limitFor(mode, simultaneous);
    const queue = []; const candidates = [];
    for (const b of Array.isArray(badges) ? badges : []) {
        if (!b || !Number.isInteger(b.appid) || b.appid <= 0) continue;
        const base = { appid: b.appid, dropsRemaining: Number.isInteger(b.dropsRemaining) ? b.dropsRemaining : null, hours: Number.isFinite(b.hours) ? b.hours : null };
        if (skip.has(b.appid)) queue.push({ ...base, state: 'excluded', reason: 'excluded by you' });
        else if (ownedSet && !ownedSet.has(b.appid)) queue.push({ ...base, state: 'not-owned', reason: 'not in this account\'s library' });
        else if (base.dropsRemaining === null) queue.push({ ...base, state: 'unknown', reason: 'the drops text was not understood: unknown, not played as if it had drops' });
        else if (base.dropsRemaining <= 0) queue.push({ ...base, state: 'done', reason: 'no drops left' });
        else candidates.push(base);
    }
    candidates.sort((a, b) => {
        const ra = rank.get(a.appid); const rb = rank.get(b.appid);
        if (ra !== undefined || rb !== undefined) return ra === undefined ? 1 : rb === undefined ? -1 : ra - rb;
        return (b.hours || 0) - (a.hours || 0) || a.appid - b.appid;
    });
    const active = [];
    candidates.forEach((c, i) => {
        const r = rank.get(c.appid);
        const why = r !== undefined ? 'your priority #' + r : 'most recorded hours first' + (c.hours !== null ? ' (' + c.hours + ' h)' : '');
        if (i < limit) { active.push(c.appid); queue.push({ ...c, state: 'active', reason: why }); }
        else queue.push({ ...c, state: 'waiting', reason: 'waiting: limit of ' + limit + ' game(s) at once' + (mode === 'lowResource' ? ' (Low Resource mode)' : '') + ' reached; ' + why });
    });
    const order = { active: 0, waiting: 1, unknown: 2, 'not-owned': 3, excluded: 4, done: 5 };
    queue.sort((a, b) => order[a.state] - order[b.state]);
    return { active, queue, limit, mode };
}

// "Check now": at most one reading per cooldown and perHour per hour. Failed attempts count too (a refused session or an error still costs Steam a request).
function createCheckLimiter({ cooldownMs = 5 * 60000, perHour = 6, now = Date.now } = {}) {
    const times = [];
    return {
        // -> { ok: true } and records the attempt, or { ok: false, retryInMs, reason }
        attempt() {
            const t = now();
            while (times.length && t - times[0] >= 3600000) times.shift();
            if (times.length && t - times[times.length - 1] < cooldownMs) return { ok: false, retryInMs: cooldownMs - (t - times[times.length - 1]), reason: 'checked a moment ago; wait for the cooldown' };
            if (times.length >= perHour) return { ok: false, retryInMs: 3600000 - (t - times[0]), reason: 'hourly limit of ' + perHour + ' manual checks reached' };
            times.push(t);
            return { ok: true };
        },
        status() { const t = now(); const recent = times.filter((x) => t - x < 3600000); return { used: recent.length, perHour, cooldownMs, lastAt: times.length ? times[times.length - 1] : null }; }
    };
}

module.exports = { plan, createCheckLimiter, MODES, LOW_LIMIT, STEAM_MAX, limitFor };
