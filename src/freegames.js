/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Free offers on Steam, read-only. Looks at the public "specials" list of the Steam store (the same data the store's
// front page uses) and keeps the games that are 100% off. Opt-in ("freeGames.enabled" in config.json) because it is one
// more internet address: store.steampowered.com. Nothing about you or your accounts is sent; it is one anonymous
// GET request every few hours. The program never claims or buys anything.
//
// Not yet checked against the live store (the author could not reach it): if the answer has another shape, the panel
// shows "unexpected answer" instead of an empty list, and "vsa-idle free-games" prints the problem.

const fs = require('fs');
const path = require('path');

const ENDPOINT = 'https://store.steampowered.com/api/featuredcategories';
const CHECK_EVERY_MS = 6 * 3600000;
const MAX_BYTES = 6 * 1024 * 1024;
const MAX_GAMES = 40;
const MAX_NOTIFY_PER_CHECK = 5;
const KEEP_SEEN = 300;
const TIMEOUT_MS = 20000;

function expiryText(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) return null;
    const iso = new Date(seconds * 1000).toISOString();
    return iso.slice(0, 10) + ' ' + iso.slice(11, 16) + ' UTC';
}

// json: the parsed answer. Returns { ok:true, games:[{ appid, name, url, expiresAt (seconds|null), expires (text|null) }] }
// or { ok:false, error }.
function parseSpecials(json) {
    const items = json && json.specials && Array.isArray(json.specials.items) ? json.specials.items : null;
    if (!items) return { ok: false, error: 'unexpected answer: no "specials" list' };

    const games = [];
    const seen = new Set();
    for (const item of items) {
        if (!item || !Number.isInteger(item.id) || item.id <= 0 || typeof item.name !== 'string') continue;
        if (item.discount_percent !== 100 || seen.has(item.id)) continue;
        seen.add(item.id);
        const exp = Number.isFinite(item.discount_expiration) && item.discount_expiration > 0 ? item.discount_expiration : null;
        games.push({
            appid: item.id,
            name: item.name.replace(/[\u0000-\u001f<>]/g, '').slice(0, 120),
            url: 'https://store.steampowered.com/app/' + item.id + '/',
            expiresAt: exp,
            expires: expiryText(exp)
        });
        if (games.length >= MAX_GAMES) break;
    }
    return { ok: true, games };
}

async function fetchSpecials({ fetchFn = fetch, country = 'us' } = {}) {
    try {
        const res = await fetchFn(ENDPOINT + '?cc=' + encodeURIComponent(country) + '&l=english', {
            redirect: 'error',
            headers: { Accept: 'application/json' },
            signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(TIMEOUT_MS) : undefined
        });
        if (res.status === 429) return { ok: false, error: 'Steam is limiting requests (HTTP 429), will try later' };
        if (res.status !== 200) return { ok: false, error: 'Steam answered HTTP ' + res.status };
        const text = await res.text();
        if (text.length > MAX_BYTES) return { ok: false, error: 'the answer was unexpectedly large' };
        let json;
        try { json = JSON.parse(text); } catch (err) { return { ok: false, error: 'unexpected answer: not JSON' }; }
        return parseSpecials(json);
    } catch (err) {
        return { ok: false, error: err && err.message ? String(err.message).slice(0, 120) : 'network error' };
    }
}

// onNew(game) is called once per game never announced before (at most 5 per check). State file: freegames.json.
function createFreeGames({ settings, file, fetchFn = fetch, now = Date.now, onNew = null, log = { info() {}, warn() {} } }) {
    let state = { checkedAt: 0, games: [], seen: [], error: null };
    try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (raw && typeof raw === 'object') {
            state = {
                checkedAt: Number.isFinite(raw.checkedAt) ? raw.checkedAt : 0,
                games: Array.isArray(raw.games) ? raw.games.filter((g) => g && Number.isInteger(g.appid) && typeof g.name === 'string').slice(0, MAX_GAMES) : [],
                seen: Array.isArray(raw.seen) ? raw.seen.filter((n) => Number.isInteger(n)).slice(-KEEP_SEEN) : [],
                error: null
            };
        }
    } catch (err) { /* first run */ }

    let busy = false;

    function save() {
        try {
            fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
            const tmp = file + '.tmp-' + process.pid;
            fs.writeFileSync(tmp, JSON.stringify({ checkedAt: state.checkedAt, games: state.games, seen: state.seen }) + '\n', { encoding: 'utf8', mode: 0o600 });
            fs.renameSync(tmp, file);
        } catch (err) { /* best effort */ }
    }

    function view() {
        const t = now() / 1000;
        return { enabled: settings.enabled, checkedAt: state.checkedAt || null, error: state.error, games: state.games.filter((g) => !g.expiresAt || g.expiresAt > t) };
    }

    async function check({ force = false } = {}) {
        if (!settings.enabled || busy) return view();
        if (!force && now() - state.checkedAt < CHECK_EVERY_MS) return view();
        busy = true;
        try {
            const result = await fetchSpecials({ fetchFn, country: settings.country });
            // a failed check is retried after the normal pause, so a broken page is not hit every minute
            state.checkedAt = now();
            if (!result.ok) {
                if (state.error !== result.error) log.warn('free games: ' + result.error + '.');
                state.error = result.error;
                save();
                return view();
            }
            state.error = null;
            state.games = result.games;
            const fresh = result.games.filter((g) => !state.seen.includes(g.appid));
            // only the games handled now count as seen: the rest (more than 5 at once) are announced at the next check
            const handled = fresh.slice(0, MAX_NOTIFY_PER_CHECK);
            state.seen = [...state.seen, ...handled.map((g) => g.appid)].slice(-KEEP_SEEN);
            save();
            if (fresh.length) log.info('free games: ' + fresh.length + ' new 100% off offer(s) on the Steam store.');
            if (onNew) for (const game of handled) { try { await onNew(game); } catch (err) { /* a failed message never stops the check */ } }
            return view();
        } finally {
            busy = false;
        }
    }

    return { check, view };
}

const PARSER_VERSION = 1; // bump when the parser changes; steam-integrations.json must say the same (a test checks)
module.exports = { PARSER_VERSION, createFreeGames, fetchSpecials, parseSpecials, ENDPOINT, CHECK_EVERY_MS };
