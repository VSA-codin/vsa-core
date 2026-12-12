/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const EventEmitter = require('node:events');
const { Idler } = require('../src/idler');

const enums = {
    EPersonaState: { Offline: 0, Online: 1, Invisible: 7 },
    EResult: { InvalidPassword: 5, AccessDenied: 15, Expired: 27, AccountDisabled: 43, LoggedInElsewhere: 6, RateLimitExceeded: 84, AccountLoginDeniedThrottle: 87 }
};

const COOKIES = ['sessionid=abc', 'steamLoginSecure=SECRET-TOKEN'];

function harness({ owned = [1, 2, 3, 4], badgeResults, dryRun = false, farm = {} } = {}) {
    const client = new EventEmitter();
    client.calls = [];
    client.steamID = { getSteamID64: () => '76561190000000000' };
    client.picsCache = { apps: {} };
    owned.forEach((id) => { client.picsCache.apps[id] = { appinfo: { common: { type: 'game' } } }; });
    client.getOwnedApps = () => owned;
    client.gamesPlayed = (a) => client.calls.push(['gamesPlayed', a]);
    client.setPersona = (p) => client.calls.push(['setPersona', p]);
    client.logOn = () => client.calls.push(['logOn']);
    client.logOff = () => client.calls.push(['logOff']);
    client.webLogOn = () => client.calls.push(['webLogOn']);

    const results = [...badgeResults];
    const fetches = [];
    const fetchBadges = async (args) => {
        fetches.push(args);
        const next = results.length > 1 ? results.shift() : results[0];
        if (next instanceof Error) throw next;
        return next;
    };

    const logs = [];
    const timers = { list: [], setTimeout: (fn, ms) => { const t = { fn, ms }; timers.list.push(t); return t; }, clearTimeout: () => {} };
    const states = {};
    const idler = new Idler({
        account: 'vsampleaccount', client, enums,
        config: { persona: 'invisible', idle: { batchSize: 2, rotateHours: 6, excludeApps: [] }, farm: { enabled: true, simultaneous: 3, recheckMinutes: 15, ...farm } },
        store: { getState: (a) => states[a] || null, setState: (a, s) => { states[a] = s; }, setToken: () => {} },
        getToken: () => 'REFRESH-TOKEN-SECRET',
        log: { info: (m) => logs.push(m), warn: (m) => logs.push(m), error: (m) => logs.push(m) },
        dryRun, fetchBadges, now: () => 1000000, timers
    });
    const flush = () => new Promise((resolve) => setImmediate(resolve));
    return { client, idler, logs, timers, fetches, flush };
}

const drops = (list) => ({ badges: list.map(([appid, dropsRemaining, hours]) => ({ appid, dropsRemaining, hours })), pages: 1, rows: list.length });
const played = (h) => h.client.calls.filter((c) => c[0] === 'gamesPlayed').map((c) => c[1]);

test('farming waits for the web session, then plays the games with drops left', async () => {
    const h = harness({ badgeResults: [drops([[1, 2, 5], [2, 0, 9], [3, 1, 1]])] });
    h.idler.start();
    h.client.emit('ownershipCached');
    await h.flush();
    assert.strictEqual(h.fetches.length, 0);
    assert.deepStrictEqual(played(h), []);

    h.client.emit('webSession', 'sid', COOKIES);
    await h.flush();
    assert.strictEqual(h.fetches.length, 1);
    assert.strictEqual(h.fetches[0].steamId, '76561190000000000');
    assert.deepStrictEqual(played(h), [[1, 3]]);
    assert.strictEqual(h.timers.list[0].ms, 15 * 60 * 1000);
});

test('web session arriving first is used as soon as ownership is cached', async () => {
    const h = harness({ badgeResults: [drops([[1, 2, 5]])] });
    h.idler.start();
    h.client.emit('webSession', 'sid', COOKIES);
    await h.flush();
    assert.strictEqual(h.fetches.length, 0);
    h.client.emit('ownershipCached');
    await h.flush();
    assert.deepStrictEqual(played(h), [[1]]);
});

test('the recheck timer reads the drops again and drops finished games', async () => {
    const h = harness({ badgeResults: [drops([[1, 2, 5], [3, 1, 1]]), drops([[3, 1, 1]])] });
    h.idler.start();
    h.client.emit('webSession', 'sid', COOKIES);
    h.client.emit('ownershipCached');
    await h.flush();
    h.timers.list[0].fn();
    await h.flush();
    assert.deepStrictEqual(played(h), [[1, 3], [3]]);
});

test('when no drops are left it falls back to the normal idle rotation', async () => {
    const h = harness({ badgeResults: [drops([[1, 0, 5], [2, 0, 3]])] });
    h.idler.start();
    h.client.emit('webSession', 'sid', COOKIES);
    h.client.emit('ownershipCached');
    await h.flush();
    assert.deepStrictEqual(played(h), [[1, 2]]);
    assert.strictEqual(h.timers.list[0].ms, 6 * 3600 * 1000);
    assert.ok(h.logs.some((l) => l.includes('no card drops left')));
});

test('an expired web session requests a new one and plans again when it arrives', async () => {
    const expired = Object.assign(new Error('login page'), { code: 'SESSION' });
    const h = harness({ badgeResults: [expired, drops([[1, 1, 1]])] });
    h.idler.start();
    h.client.emit('webSession', 'sid', COOKIES);
    h.client.emit('ownershipCached');
    await h.flush();
    assert.ok(h.client.calls.some((c) => c[0] === 'webLogOn'));
    assert.deepStrictEqual(played(h), []);
    h.client.emit('webSession', 'sid2', COOKIES);
    await h.flush();
    assert.deepStrictEqual(played(h), [[1]]);
});

test('a Steam error while reading drops falls back to idling instead of stopping', async () => {
    const h = harness({ badgeResults: [Object.assign(new Error('Steam answered HTTP 500'), { code: 'HTTP' })] });
    h.idler.start();
    h.client.emit('webSession', 'sid', COOKIES);
    h.client.emit('ownershipCached');
    await h.flush();
    assert.deepStrictEqual(played(h), [[1, 2]]);
    assert.ok(h.logs.some((l) => l.includes('could not read card drops')));
});

test('a page without rows is reported, not treated as a silent success', async () => {
    const h = harness({ badgeResults: [{ badges: [], pages: 1, rows: 0 }] });
    h.idler.start();
    h.client.emit('webSession', 'sid', COOKIES);
    h.client.emit('ownershipCached');
    await h.flush();
    assert.ok(h.logs.some((l) => l.includes('no game rows')));
    assert.match(h.idler.snapshot().farm.error, /no game rows/, 'the panel shows a failed reading, not "no drops left"');
});

test('rows whose drops text is not understood are a failed reading, and a few of them are only warned about', async () => {
    const unknownOnly = harness({ badgeResults: [{ badges: [{ appid: 5, dropsRemaining: 0, dropsKnown: false, hours: 1 }], pages: 1, rows: 1, unrecognized: 1 }] });
    unknownOnly.idler.start();
    unknownOnly.client.emit('webSession', 'sid', COOKIES);
    unknownOnly.client.emit('ownershipCached');
    await unknownOnly.flush();
    assert.match(unknownOnly.idler.snapshot().farm.error, /not understood/);

    const mixed = harness({ badgeResults: [{ badges: [{ appid: 5, dropsRemaining: 0, dropsKnown: false, hours: 1 }, { appid: 6, dropsRemaining: 2, dropsKnown: true, hours: 3 }], pages: 1, rows: 2, unrecognized: 1 }] });
    mixed.idler.start();
    mixed.client.emit('webSession', 'sid', COOKIES);
    mixed.client.emit('ownershipCached');
    await mixed.flush();
    assert.strictEqual(mixed.idler.snapshot().farm.error, null);
    assert.ok(mixed.logs.some((l) => l.includes('not understood; those games are not farmed')));
});

test('dry run shows the farm plan but plays nothing and schedules nothing', async () => {
    const h = harness({ dryRun: true, badgeResults: [drops([[1, 2, 5]])] });
    h.idler.start();
    h.client.emit('webSession', 'sid', COOKIES);
    h.client.emit('ownershipCached');
    await h.flush();
    assert.deepStrictEqual(played(h), []);
    assert.strictEqual(h.timers.list.length, 0);
    assert.ok(h.logs.some((l) => l.includes('would farm')));
});

test('another session playing pauses farming; a stopped idler ignores a late lookup', async () => {
    const h = harness({ badgeResults: [drops([[1, 2, 5]])] });
    h.idler.start();
    h.client.emit('webSession', 'sid', COOKIES);
    h.client.emit('ownershipCached');
    h.client.emit('playingState', true, 570);
    await h.flush();
    assert.deepStrictEqual(played(h), []);

    const h2 = harness({ badgeResults: [drops([[1, 2, 5]])] });
    h2.idler.start();
    h2.client.emit('webSession', 'sid', COOKIES);
    h2.client.emit('ownershipCached');
    h2.idler.stop();
    await h2.flush();
    assert.deepStrictEqual(played(h2), [[]]);
});

test('farming never logs cookies, tokens or the full login name', async () => {
    const h = harness({ badgeResults: [drops([[1, 2, 5]])] });
    h.idler.start();
    h.client.emit('webSession', 'sid', COOKIES);
    h.client.emit('ownershipCached');
    await h.flush();
    const text = h.logs.join('\n');
    assert.ok(!text.includes('SECRET-TOKEN') && !text.includes('REFRESH-TOKEN-SECRET') && !text.includes('vsampleaccount'));
});

test('farm disabled in the config keeps the old behaviour and never reads badges', async () => {
    const h = harness({ badgeResults: [drops([[1, 2, 5]])], farm: { enabled: false } });
    h.idler.start();
    h.client.emit('webSession', 'sid', COOKIES);
    h.client.emit('ownershipCached');
    await h.flush();
    assert.strictEqual(h.fetches.length, 0);
    assert.deepStrictEqual(played(h), [[1, 2]]);
});

test('a refused new web session does not loop: one request, then normal idling', async () => {
    const expired = Object.assign(new Error('Steam redirected to steamcommunity.com/id/<name>/badges (HTTP 302)'), { code: 'SESSION' });
    const h = harness({ badgeResults: [expired] }); // every reading is refused
    h.idler.start();
    h.client.emit('webSession', 'sid', COOKIES);
    h.client.emit('ownershipCached');
    await h.flush();
    assert.strictEqual(h.client.calls.filter((c) => c[0] === 'webLogOn').length, 1);
    h.client.emit('webSession', 'sid2', COOKIES);
    await h.flush();
    h.client.emit('webSession', 'sid3', COOKIES);
    await h.flush();
    assert.strictEqual(h.client.calls.filter((c) => c[0] === 'webLogOn').length, 1);
    assert.deepStrictEqual(played(h), [[1, 2]]);
    assert.ok(h.logs.some((l) => l.includes('refused a new web session too')));
    assert.ok(h.logs.some((l) => l.includes('steamcommunity.com/id/<name>/badges')));
});
