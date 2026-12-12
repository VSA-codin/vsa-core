/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Reads the "badges" page of a Steam profile to learn which games still have
// trading card drops left. Parsing is pure (parseBadgesPage); fetchBadges does
// the network part with an injectable fetch so it can be tested without Steam.
//
// A profile with a custom address answers /profiles/<id>/badges with a redirect to /id/<name>/badges (seen in a real log); fetchBadges follows exactly that one.
//
// Checked against a real page only in part. A sanitized outline of one live badges
// page (28 Nov 2026) showed: each row is a <div> whose attributes come BEFORE the
// class ("<div id=\"badge_gamebadge_<appid>_1_0\" data-panel=... class=\"badge_row
// is_link\">"), the "/gamecards/<appid>" link is on the "badge_row_overlay" anchor
// inside the row, before "badge_row_inner", and the drops text reads "No card drops
// remaining". Not yet confirmed on a live page: the exact text for a game that still
// has drops ("N card drops remaining") and the hours text. If Steam changes the page,
// nothing breaks silently: fetchBadges reports a page without rows, and
// "vsa-idle farm-check" can save the raw page so the patterns can be checked.

// A row starts at a <div> whose class list has the token "badge_row" (not "badge_row_inner").
const BADGE_ROW = /<div\b[^>]{0,2000}?\bclass="([^"]{0,400})"/g; // the class list is checked for the token badge_row in code (a pattern with nested optional groups was quadratic on adversarial input)
const GAMECARDS_LINK = /\/gamecards\/(\d+)/;
const DROPS_REMAINING = /(\d+)\s+card\s+drops?\s+remaining/i;
const NO_DROPS = /no\s+card\s+drops?\s+remaining/i; // the one wording confirmed on a live page
const HOURS_ON_RECORD = /([\d.,]+)\s*hrs?\s+on\s+record/i;

const MAX_PAGES = 40;
const MAX_PAGE_CHARS = 6 * 1024 * 1024; // a badges page is far smaller; anything bigger is cut, not parsed (found by the fuzzing lab: very long input made the row pattern slow)
const PAGE_DELAY_MS = 1000;
const REQUEST_TIMEOUT_MS = 20000;

// Returns the games found on one badges page:
// [{ appid, dropsRemaining, dropsKnown, hours }]. hours is null when the page does not show it. dropsKnown is false when the row says
// neither "N card drops remaining" nor "No card drops remaining": its dropsRemaining (0) is then a placeholder, NOT a reading.
function parseBadgesPage(html) {
    const text = String(html || '').slice(0, MAX_PAGE_CHARS);
    const starts = [];
    let match;

    BADGE_ROW.lastIndex = 0;
    while ((match = BADGE_ROW.exec(text)) !== null) { if (match[1].split(/\s+/).includes('badge_row')) starts.push(match.index); }

    const games = new Map();

    starts.forEach((start, i) => {
        const chunk = text.slice(start, i + 1 < starts.length ? starts[i + 1] : text.length);
        const link = GAMECARDS_LINK.exec(chunk);
        if (!link) return; // a badge that is not tied to a game with cards

        const appid = Number(link[1]);
        if (!Number.isSafeInteger(appid) || appid <= 0) return;

        const drops = DROPS_REMAINING.exec(chunk);
        const hours = HOURS_ON_RECORD.exec(chunk);
        const parsedHours = hours ? parseFloat(hours[1].replace(/,/g, '')) : NaN;

        const entry = {
            appid,
            dropsRemaining: drops ? Number(drops[1]) : 0,
            dropsKnown: Boolean(drops) || NO_DROPS.test(chunk),
            hours: Number.isFinite(parsedHours) ? parsedHours : null
        };

        // A game can appear twice (regular and foil badge); keep the larger drop count.
        const known = games.get(appid);
        if (!known || entry.dropsRemaining > known.dropsRemaining || (entry.dropsKnown && !known.dropsKnown)) games.set(appid, entry);
    });

    return [...games.values()];
}

// Profiles with a custom address are answered with a redirect from /profiles/<steamid>/badges
// to /id/<name>/badges. That one shape, on steamcommunity.com over https, is followed;
// anything else (the login page, another host) is not and counts as a lost session.
const VANITY_BADGES_PATH = /^\/id\/[A-Za-z0-9_-]{2,64}\/badges\/?$/;

function vanityBadgesPath(res, base) {
    try {
        const location = res.headers && typeof res.headers.get === 'function' ? res.headers.get('location') : null;
        if (!location) return null;
        const u = new URL(location, base);
        if (u.protocol !== 'https:' || u.hostname !== 'steamcommunity.com' || !VANITY_BADGES_PATH.test(u.pathname)) return null;
        return u.pathname.endsWith('/') ? u.pathname : u.pathname + '/';
    } catch (e) {
        return null;
    }
}

// Where a redirect points, for the log: host and path only (no query, no SteamID), so it is safe to print.
function describeRedirect(res, base) {
    try {
        const location = res.headers && typeof res.headers.get === 'function' ? res.headers.get('location') : null;
        if (!location) return 'an unknown address (HTTP ' + res.status + ')';
        const u = new URL(location, base);
        return u.hostname + u.pathname.replace(/\d{17}/g, '<id>').replace(/^\/id\/[^/]*/, '/id/<name>').slice(0, 80) + ' (HTTP ' + res.status + ')';
    } catch (e) {
        return 'an unreadable address (HTTP ' + res.status + ')';
    }
}

function sessionError(message) {
    return Object.assign(new Error(message), { code: 'SESSION' });
}

function httpError(status) {
    return Object.assign(new Error('Steam answered HTTP ' + status), { code: status === 429 ? 'RATE' : 'HTTP', status });
}

// cookies: the array steam-user gives in its "webSession" event.
// Returns { badges: [{ appid, dropsRemaining, dropsKnown, hours }], pages, rows, unrecognized } (unrecognized: rows whose drops text was not understood).
// Throws an error with code SESSION (login needed again), RATE or HTTP.
async function fetchBadges({
    steamId, cookies, fetchFn = fetch, maxPages = MAX_PAGES, delayMs = PAGE_DELAY_MS,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), onPage = () => {}
}) {
    if (!/^\d{17}$/.test(String(steamId))) throw new Error('Invalid SteamID.');
    if (!Array.isArray(cookies) || cookies.length === 0) throw sessionError('No web session.');

    const cookieHeader = cookies.map((c) => String(c).split(';')[0]).join('; ');
    const all = new Map();
    let pages = 0;
    let rows = 0;
    let basePath = '/profiles/' + steamId + '/badges/'; // becomes /id/<name>/badges/ for a profile with a custom address

    for (let page = 1; page <= maxPages; page++) {
        if (page > 1) await sleep(delayMs);

        let res;
        let url;
        for (let hops = 0; ; hops++) {
            url = 'https://steamcommunity.com' + basePath + '?l=english&p=' + page;
            res = await fetchFn(url, {
                redirect: 'manual',
                headers: { Cookie: cookieHeader, 'User-Agent': 'Mozilla/5.0 (compatible; vsa-idle)' },
                signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(REQUEST_TIMEOUT_MS) : undefined
            });
            if (res.status >= 300 && res.status < 400 && hops < 2) {
                const next = vanityBadgesPath(res, url);
                if (next && next !== basePath) { basePath = next; continue; }
            }
            break;
        }

        if (res.status >= 300 && res.status < 400) throw sessionError('Steam redirected to ' + describeRedirect(res, url));
        if (res.status === 401 || res.status === 403) throw sessionError('Steam refused the web session.');
        if (res.status !== 200) throw httpError(res.status);

        const html = await res.text();
        if (html.length > MAX_PAGE_CHARS) throw Object.assign(new Error('Steam sent a page larger than the limit (' + MAX_PAGE_CHARS + ' characters)'), { code: 'HTTP' });
        onPage(page, html);
        pages++;

        const found = parseBadgesPage(html);
        if (found.length === 0) break; // past the last page

        rows += found.length;
        for (const g of found) {
            const known = all.get(g.appid);
            if (!known || g.dropsRemaining > known.dropsRemaining || (g.dropsKnown && !known.dropsKnown)) all.set(g.appid, g);
        }
    }

    const badges = [...all.values()];
    return { badges, pages, rows, unrecognized: badges.filter((b) => !b.dropsKnown).length };
}

const PARSER_VERSION = 1; // bump when the parser changes; steam-integrations.json must say the same (a test checks)
module.exports = { PARSER_VERSION, parseBadgesPage, fetchBadges, MAX_PAGES };
