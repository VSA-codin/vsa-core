/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
// The scheduler and the history inside the real Idler (spec 13.1, 13.2): queue with reasons, per-account exclusions, priority, low resource mode,
// history of readings, "check now" limits. Steam is a fake client; nothing here touches the network.
const test = require('node:test');
const assert = require('node:assert');
const EventEmitter = require('node:events');
const { Idler } = require('../src/idler');
const { createFarmHistory } = require('../src/farm-history');

const enums = { EPersonaState: { Offline: 0, Online: 1, Invisible: 7 }, EResult: { InvalidPassword: 5, AccessDenied: 15, Expired: 27, AccountDisabled: 43, LoggedInElsewhere: 6, RateLimitExceeded: 84, AccountLoginDeniedThrottle: 87 } };
const COOKIES = ['sessionid=abc', 'steamLoginSecure=SECRET-TOKEN'];

function harness({ badgeResults, farm = {}, owned = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] } = {}) {
    const client = new EventEmitter(); client.calls = [];
    client.steamID = { getSteamID64: () => '76561190000000000' }; client.picsCache = { apps: {} };
    owned.forEach((id) => { client.picsCache.apps[id] = { appinfo: { common: { type: 'game' } } }; });
    client.getOwnedApps = () => owned;
    client.gamesPlayed = (a) => client.calls.push(['gamesPlayed', a]); client.setPersona = () => {}; client.logOn = () => {}; client.logOff = () => {}; client.webLogOn = () => {};
    const results = [...badgeResults]; let fetches = 0;
    const fetchBadges = async () => { fetches++; const n = results.length > 1 ? results.shift() : results[0]; if (n instanceof Error) throw n; return n; };
    let t = 1000000; const timers = { setTimeout: () => ({}), clearTimeout: () => {} };
    const farmHistory = createFarmHistory({ now: () => t });
    const idler = new Idler({
        account: 'vsampleaccount', client, enums,
        config: { persona: 'invisible', idle: { batchSize: 2, rotateHours: 6, excludeApps: [] }, farm: { enabled: true, simultaneous: 3, recheckMinutes: 15, mode: 'balanced', priority: [], excluded: [], ...farm } },
        store: { getState: () => null, setState: () => {}, setToken: () => {} }, getToken: () => 'x',
        log: { info() {}, warn() {}, error() {} }, fetchBadges, farmHistory, now: () => t, timers
    });
    const flush = () => new Promise((r) => setImmediate(r));
    return { client, idler, farmHistory, flush, fetches: () => fetches, advance: (ms) => { t += ms; } };
}
const drops = (list, extra = {}) => ({ badges: list.map(([appid, dropsRemaining, hours]) => ({ appid, dropsRemaining, hours })), pages: 1, rows: list.length, ...extra });
const played = (h) => h.client.calls.filter((c) => c[0] === 'gamesPlayed').map((c) => c[1]);
async function boot(h) { h.idler.start(); h.client.emit('ownershipCached'); h.client.emit('webSession', 'sid', COOKIES); await h.flush(); }

test('the queue in the snapshot says which games play, which wait and why; the played list is the plan\'s active list', async () => {
    const h = harness({ badgeResults: [drops([[1, 2, 5], [2, 1, 9], [3, 1, 1], [4, 1, 100], [5, 0, 7]])], farm: { priority: [3] } });
    await boot(h);
    assert.deepStrictEqual(played(h), [[3, 4, 2]]);
    const q = h.idler.snapshot().farm.queue;
    assert.deepStrictEqual(q.filter((x) => x.state === 'active').map((x) => x.appid), [3, 4, 2]);
    assert.match(q.find((x) => x.appid === 3).reason, /your priority #1/);
    assert.match(q.find((x) => x.appid === 1).reason, /^waiting: limit of 3/);
    assert.strictEqual(q.find((x) => x.appid === 4).playing, true); assert.strictEqual(q.find((x) => x.appid === 1).playing, false);
});
test('per-account exclusions are never played, and the global exclude list still applies', async () => {
    const h = harness({ badgeResults: [drops([[1, 1, 9], [2, 1, 8], [3, 1, 7]])], farm: { excluded: [1] } });
    h.idler.config.idle.excludeApps = [2];
    await boot(h);
    assert.deepStrictEqual(played(h), [[3]]);
    assert.ok(!h.idler.snapshot().farm.games.some((g) => g.appid === 1 || g.appid === 2));
});
test('low resource mode limits the games played at once to 8', async () => {
    const rows = Array.from({ length: 12 }, (_, i) => [i + 1, 1, 12 - i]);
    const h = harness({ badgeResults: [drops(rows)], farm: { mode: 'lowResource', simultaneous: 32 }, owned: rows.map((r) => r[0]) });
    await boot(h);
    assert.strictEqual(played(h)[0].length, 8);
    assert.strictEqual(h.idler.snapshot().farm.mode, 'lowResource');
});
test('every reading is recorded: a good one, an unreadable page (kept as such), and an error; the last good data survives', async () => {
    const h = harness({ badgeResults: [drops([[1, 2, 1], [2, 1, 1], [3, 1, 1]]), new Error('timeout'), drops([], { rows: 0 })] });
    await boot(h);
    h.idler.checkLimiter = { attempt: () => ({ ok: true }), status: () => ({}) };
    h.idler._plan(false); await h.flush(); h.idler._plan(false); await h.flush();
    const s = h.idler.snapshot().farm;
    assert.strictEqual(s.readings.consecutiveFailures, 2); assert.strictEqual(s.readings.structureChangeSuspected, true);
    assert.strictEqual(s.completion.dropsLeft, 4); assert.strictEqual(s.completion.known, true);
    assert.deepStrictEqual(h.farmHistory.readingsOf(h.idler.label).map((r) => r.kind), ['ok', 'error', 'unreadable']);
});
test('"check now" respects the cooldown and the hourly cap, and does nothing when farming is off or the account is paused', async () => {
    const h = harness({ badgeResults: [drops([[1, 1, 1]])] });
    await boot(h);
    assert.strictEqual(h.fetches(), 1);
    const first = h.idler.checkNow(); await h.flush(); assert.strictEqual(first.ok, true); assert.strictEqual(h.fetches(), 2);
    const second = h.idler.checkNow(); assert.strictEqual(second.ok, false); assert.match(second.reason, /cooldown/); assert.strictEqual(h.fetches(), 2);
    h.advance(6 * 60000); assert.strictEqual(h.idler.checkNow().ok, true);
    h.idler.paused = true; assert.strictEqual(h.idler.checkNow().ok, false);
    const off = harness({ badgeResults: [drops([[1, 1, 1]])], farm: { enabled: false } }); assert.match(off.idler.checkNow().reason, /off/);
});
test('a history that cannot be written never stops farming', async () => {
    const h = harness({ badgeResults: [drops([[1, 1, 1]])] });
    h.idler.farmHistory = { record() { throw new Error('disk full'); }, status() { return null; }, completion() { return null; } };
    await boot(h); assert.deepStrictEqual(played(h), [[1]]);
});
