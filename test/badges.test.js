/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { parseBadgesPage, fetchBadges } = require('../src/badges');

// Markup shaped like the outline of a real page (attributes before the class, the
// gamecards link on the overlay anchor inside the row, "badge_row_inner" after it). The
// texts for games that still have drops are assumptions. The ids and links are made up.
function row(appid, { drops, hours, foil = false } = {}) {
    return '<div id="badge_gamebadge_' + appid + '_1_0" data-panel="{&quot;clickOnActivate&quot;:&quot;firstChild&quot;}" role="button" class="badge_row is_link">' +
        '<a class="badge_row_overlay" href="https://steamcommunity.com/profiles/76561190000000000/gamecards/' + appid + '/' + (foil ? '?border=1' : '') + '"></a>' +
        '<div class="badge_row_inner">' +
        '<div class="badge_title_stats_playtime">' + (hours === undefined ? '' : hours + ' hrs on record') + '</div>' +
        (drops === undefined ? '' : '<div class="badge_title_stats_drops"><span class="progress_info_bold">' + drops + '</span></div>') +
        '</div></div>';
}

const PAGE = '<html><body>' +
    row(10, { drops: '3 card drops remaining', hours: '12.5' }) +
    row(20, { drops: '1 card drop remaining', hours: '1,204.0' }) +
    row(30, { drops: 'No card drops remaining', hours: '40' }) +
    row(40, { hours: '2.0' }) +
    '<div id="badge_badge_71" class="badge_row is_link"><a class="badge_row_overlay" href="https://steamcommunity.com/profiles/1/badges/71/"></a><div class="badge_row_inner">event badge, no gamecards link</div></div>' +
    row(10, { drops: '1 card drop remaining', hours: '12.5', foil: true }) +
    '</body></html>';

test('parseBadgesPage reads drops and hours per game', () => {
    const games = parseBadgesPage(PAGE);
    const byId = Object.fromEntries(games.map((g) => [g.appid, g]));
    assert.deepStrictEqual(byId[10], { appid: 10, dropsRemaining: 3, dropsKnown: true, hours: 12.5 });
    assert.deepStrictEqual(byId[20], { appid: 20, dropsRemaining: 1, dropsKnown: true, hours: 1204 });
    assert.strictEqual(byId[30].dropsRemaining, 0);
    assert.strictEqual(byId[30].dropsKnown, true);
    assert.strictEqual(byId[40].dropsRemaining, 0);
    assert.strictEqual(byId[40].dropsKnown, false, 'no drops text: a placeholder, not a reading');
});

test('parseBadgesPage skips badges without a gamecards link and merges duplicates', () => {
    const games = parseBadgesPage(PAGE);
    assert.deepStrictEqual(games.map((g) => g.appid).sort((a, b) => a - b), [10, 20, 30, 40]);
    assert.strictEqual(games.find((g) => g.appid === 10).dropsRemaining, 3);
});

test('parseBadgesPage copes with empty and odd input', () => {
    assert.deepStrictEqual(parseBadgesPage(''), []);
    assert.deepStrictEqual(parseBadgesPage(null), []);
    assert.deepStrictEqual(parseBadgesPage('<div class="badge_row"><a href="/gamecards/0/"></a></div>'), []);
});

test('parseBadgesPage finds rows whatever the attribute order, but not badge_row_inner alone', () => {
    const plain = '<div class="badge_row"><a href="/gamecards/55/"></a>2 card drops remaining</div>';
    assert.deepStrictEqual(parseBadgesPage(plain).map((g) => [g.appid, g.dropsRemaining]), [[55, 2]]);
    const classFirst = '<div class="badge_row is_link" id="x"><a href="/gamecards/56/"></a>1 card drop remaining</div>';
    assert.deepStrictEqual(parseBadgesPage(classFirst).map((g) => [g.appid, g.dropsRemaining]), [[56, 1]]);
    assert.deepStrictEqual(parseBadgesPage('<div class="badge_row_inner"><a href="/gamecards/57/"></a>3 card drops remaining</div>'), []);
    const twoRows = row(61, { drops: '2 card drops remaining' }) + row(62, { drops: 'No card drops remaining' });
    assert.deepStrictEqual(parseBadgesPage(twoRows).map((g) => [g.appid, g.dropsRemaining]), [[61, 2], [62, 0]]);
});

function fakeFetch(pages, log) {
    return async (url, opts) => {
        log.push({ url, opts });
        const m = /[?&]p=(\d+)/.exec(url);
        const page = Number(m[1]);
        const body = pages[page - 1];
        if (typeof body === 'number') return { status: body, text: async () => '' };
        return { status: 200, text: async () => (body === undefined ? '<html></html>' : body) };
    };
}

const COOKIES = ['sessionid=abc; Path=/', 'steamLoginSecure=SECRET-TOKEN; Path=/; Secure'];
const noSleep = async () => {};

test('fetchBadges reads pages until one has no rows and merges them', async () => {
    const log = [];
    const res = await fetchBadges({
        steamId: '76561190000000000', cookies: COOKIES, sleep: noSleep,
        fetchFn: fakeFetch([row(1, { drops: '2 card drops remaining' }), row(2, { drops: '1 card drop remaining' })], log)
    });
    assert.deepStrictEqual(res.badges.map((b) => b.appid).sort(), [1, 2]);
    assert.strictEqual(res.pages, 3);
    assert.strictEqual(res.rows, 2);
    assert.strictEqual(log.length, 3);
});

test('fetchBadges sends only name=value cookies, never follows redirects, and only talks to steamcommunity.com', async () => {
    const log = [];
    await fetchBadges({ steamId: '76561190000000000', cookies: COOKIES, sleep: noSleep, fetchFn: fakeFetch([], log) });
    assert.strictEqual(log[0].opts.headers.Cookie, 'sessionid=abc; steamLoginSecure=SECRET-TOKEN');
    assert.strictEqual(log[0].opts.redirect, 'manual');
    assert.ok(log.every((c) => new URL(c.url).hostname === 'steamcommunity.com'));
});

test('fetchBadges maps redirects and 401/403 to SESSION, 429 to RATE, other codes to HTTP', async () => {
    const run = (status) => fetchBadges({ steamId: '76561190000000000', cookies: COOKIES, sleep: noSleep, fetchFn: fakeFetch([status], []) });
    await assert.rejects(run(302), { code: 'SESSION' });
    await assert.rejects(run(401), { code: 'SESSION' });
    await assert.rejects(run(403), { code: 'SESSION' });
    await assert.rejects(run(429), { code: 'RATE' });
    await assert.rejects(run(500), { code: 'HTTP' });
});

test('fetchBadges validates its input and does not leak cookies in errors', async () => {
    await assert.rejects(fetchBadges({ steamId: 'abc', cookies: COOKIES }), /Invalid SteamID/);
    await assert.rejects(fetchBadges({ steamId: '76561190000000000', cookies: [] }), { code: 'SESSION' });
    try {
        await fetchBadges({ steamId: '76561190000000000', cookies: COOKIES, sleep: noSleep, fetchFn: fakeFetch([500], []) });
    } catch (err) {
        assert.ok(!String(err.message).includes('SECRET-TOKEN'));
    }
});

test('fetchBadges stops at maxPages', async () => {
    const log = [];
    const pages = Array.from({ length: 10 }, (_, i) => row(i + 1, { drops: '1 card drop remaining' }));
    const res = await fetchBadges({ steamId: '76561190000000000', cookies: COOKIES, sleep: noSleep, maxPages: 4, fetchFn: fakeFetch(pages, log) });
    assert.strictEqual(res.pages, 4);
    assert.strictEqual(log.length, 4);
});

test('a redirect is reported with host and path only, never the SteamID or a query', async () => {
    const fetchFn = async () => ({ status: 302, headers: { get: (k) => (k === 'location' ? 'https://steamcommunity.com/profiles/76561190000000000/badges/?l=english&secret=1' : null) }, text: async () => '' });
    await assert.rejects(fetchBadges({ steamId: '76561190000000000', cookies: COOKIES, sleep: noSleep, fetchFn }), (err) => {
        assert.strictEqual(err.code, 'SESSION');
        assert.ok(err.message.includes('steamcommunity.com/profiles/<id>/badges'));
        assert.ok(!/76561190000000000|secret/.test(err.message));
        return true;
    });
});

test('a redirect to the custom-address badges page is followed once and remembered for later pages', async () => {
    const calls = [];
    const fetchFn = async (url, opts) => {
        calls.push({ url, cookie: opts.headers.Cookie });
        if (url.includes('/profiles/')) {
            return { status: 302, headers: { get: () => 'https://steamcommunity.com/id/some_name/badges/' }, text: async () => '' };
        }
        const page = Number(/[?&]p=(\d+)/.exec(url)[1]);
        return { status: 200, text: async () => (page === 1 ? row(10, { drops: 2, hours: 3 }) : '<html></html>') };
    };
    const result = await fetchBadges({ steamId: '76561190000000000', cookies: COOKIES, sleep: noSleep, fetchFn });
    assert.deepStrictEqual(result.badges.map((b) => b.appid), [10]);
    assert.strictEqual(calls.filter((c) => c.url.includes('/profiles/')).length, 1); // page 2 goes straight to /id/
    assert.ok(calls.every((c) => new URL(c.url).hostname === 'steamcommunity.com'));
});

test('redirects to the login page, another host or a non-badges path are not followed', async () => {
    for (const target of ['https://steamcommunity.com/login/home/', 'https://evil.example/id/x/badges/', 'http://steamcommunity.com/id/x/badges/', 'https://steamcommunity.com/id/x/inventory/']) {
        const fetchFn = async () => ({ status: 302, headers: { get: () => target }, text: async () => '' });
        await assert.rejects(fetchBadges({ steamId: '76561190000000000', cookies: COOKIES, sleep: noSleep, fetchFn }), { code: 'SESSION' }, target);
    }
});

test('the log text for a redirect hides the custom name', async () => {
    const fetchFn = async () => ({ status: 302, headers: { get: () => 'https://steamcommunity.com/login/home/?goto=%2Fid%2Fsecretname' }, text: async () => '' });
    await assert.rejects(fetchBadges({ steamId: '76561190000000000', cookies: COOKIES, sleep: noSleep, fetchFn }), (err) => !/secretname/.test(err.message));
});

test('rows whose drops text is not understood are marked, not read as "zero drops"', async () => {
    const row = (id, text) => '<div id="badge_gamebadge_' + id + '_1_0" class="badge_row is_link"><a class="badge_row_overlay" href="https://steamcommunity.com/profiles/1/gamecards/' + id + '/"></a><div class="badge_row_inner">' + text + '</div></div>';
    const html = row(10, '<span>2 card drops remaining</span>') + row(20, '<span>No card drops remaining</span>') + row(30, '<span>Something new Steam wrote</span>');
    const byId = new Map(parseBadgesPage(html).map((g) => [g.appid, g]));
    assert.strictEqual(byId.get(10).dropsKnown, true);
    assert.strictEqual(byId.get(10).dropsRemaining, 2);
    assert.strictEqual(byId.get(20).dropsKnown, true);
    assert.strictEqual(byId.get(20).dropsRemaining, 0);
    assert.strictEqual(byId.get(30).dropsKnown, false);

    let page = 0;
    const fetchFn = async () => ({ status: 200, headers: { get: () => null }, text: async () => (++page === 1 ? html : '') });
    const res = await fetchBadges({ steamId: '76561190000000001', cookies: ['sessionid=x'], fetchFn, sleep: async () => {}, delayMs: 0 });
    assert.strictEqual(res.rows, 3);
    assert.strictEqual(res.unrecognized, 1);
});
