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
const health = require('../src/account-health');

const enums = { EPersonaState: { Offline: 0, Online: 1, Invisible: 7 }, EResult: { InvalidPassword: 5, AccessDenied: 15, Expired: 27, AccountDisabled: 43, LoggedInElsewhere: 6, RateLimitExceeded: 84, AccountLoginDeniedThrottle: 87 } };
function make() {
    const c = new EventEmitter();
    c.picsCache = { apps: { 1: { appinfo: { common: { type: 'game' } } } } };
    c.getOwnedApps = () => [1]; c.gamesPlayed = () => {}; c.setPersona = () => {}; c.logOn = () => {}; c.logOff = () => {}; c.steamID = { getSteamID64: () => '76561198000000000' };
    let clock = 1000000; const timers = { setTimeout: (fn, ms) => ({ fn, ms }), clearTimeout: () => {} };
    const idler = new Idler({ account: 'someone', client: c, enums, config: { persona: 'invisible', idle: { batchSize: 1, rotateHours: 6, excludeApps: [] } }, store: { getState: () => null, setState() {}, setToken() {} }, getToken: () => 'T', log: { info() {}, warn() {}, error() {} }, now: () => clock, timers, onPlanned() {}, onNeedsLogin() {} });
    return { c, idler, tick: (ms) => { clock += ms; } };
}

test('derive maps real engine statuses to the states of the spec', () => {
    const d = (f) => health.derive(Object.assign({ now: 1000 }, f));
    assert.strictEqual(d({ status: 'connecting' }).state, 'connecting');
    assert.strictEqual(d({ status: 'queued' }).queue, 'waiting');
    assert.strictEqual(d({ status: 'reconnecting', lastErrorKind: 'retry' }).state, 'reconnecting');
    assert.strictEqual(d({ status: 'reconnecting', lastErrorKind: 'slow' }).state, 'rate-limited');
    assert.strictEqual(d({ status: 'needs-login' }).state, 'auth-required');
    assert.strictEqual(d({ status: 'needs-login' }).severity, 'bad');
    assert.strictEqual(d({ status: 'paused', pausedBy: 'schedule' }).state, 'scheduled-pause');
    assert.strictEqual(d({ status: 'paused', pausedBy: 'limit' }).state, 'paused-limit');
    assert.strictEqual(d({ status: 'paused', pausedBy: 'quarantine' }).state, 'quarantined');
    assert.strictEqual(d({ status: 'online', mode: 'farming' }).state, 'farming');
    assert.strictEqual(d({ status: 'online', mode: 'idling' }).state, 'idling');
    assert.strictEqual(d({ status: 'online', mode: null, libraryWaitSince: 5 }).state, 'waiting-library');
    assert.strictEqual(d({ status: 'online', mode: null, libraryWaitSince: null }).state, 'online-idle');
    assert.strictEqual(d({ status: 'something-new' }).state, 'unknown');
    assert.strictEqual(d({ status: 'something-new' }).needsAttention, true);
});

test('card data age and last error come only from what was recorded', () => {
    const r = health.derive({ status: 'online', mode: 'farming', now: 100000, farmCheckedAt: 40000, farmError: 'the badge page had no game rows', lastErrorText: 'x', lastErrorKind: 'retry', lastErrorAt: 5, lastGoodAt: 7, reconnects: 2 });
    assert.strictEqual(r.cardDataAgeSeconds, 60); assert.strictEqual(r.reconnects, 2); assert.strictEqual(r.lastGoodAt, 7);
    assert.match(r.cardDataProblem, /no game rows/); assert.deepStrictEqual(r.lastError, { text: 'x', kind: 'retry', at: 5 });
    const none = health.derive({ status: 'connecting', now: 1 });
    assert.strictEqual(none.cardDataAgeSeconds, null); assert.strictEqual(none.lastError, null); assert.strictEqual(none.lastGoodAt, null);
});

test('error text is short and hides token-like runs', () => {
    const t = health.safeErrorText(new Error('bad ' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6' + '\nnext'));
    assert.ok(!t.includes('A1b2C3d4E5f6') && t.includes('[hidden]') && !t.includes('\n'));
    assert.ok(health.safeErrorText(new Error('x'.repeat(500))).length <= 120);
    assert.strictEqual(health.safeErrorText(null), 'unknown error');
});

test('arrange puts problems first and filters', () => {
    const rows = [{ account: 'b', health: { state: 'farming', severity: 'ok', needsAttention: false } }, { account: 'a', health: { state: 'auth-required', severity: 'bad', needsAttention: true } }, { account: 'c', health: { state: 'reconnecting', severity: 'warn', needsAttention: true } }];
    assert.deepStrictEqual(health.arrange(rows).map((r) => r.account), ['a', 'c', 'b']);
    assert.deepStrictEqual(health.arrange(rows, { attentionOnly: true }).map((r) => r.account), ['a', 'c']);
    assert.deepStrictEqual(health.arrange(rows, { state: 'farming' }).map((r) => r.account), ['b']);
});

test('an idler counts reconnects, remembers the last good login and the last error in its snapshot', () => {
    const { c, idler, tick } = make();
    idler.start();
    assert.strictEqual(idler.snapshot().health.state, 'connecting');
    c.emit('loggedOn');
    const first = idler.snapshot().health; assert.strictEqual(first.lastGoodAt, 1000000); assert.strictEqual(first.reconnects, 0);
    tick(5000);
    c.emit('error', Object.assign(new Error('network down'), { eresult: 3 }));
    const h = idler.snapshot().health;
    assert.strictEqual(h.state, 'reconnecting'); assert.strictEqual(h.reconnects, 1); assert.strictEqual(h.lastError.text, 'network down'); assert.strictEqual(h.lastGoodAt, 1000000);
    c.emit('error', Object.assign(new Error('slow down'), { eresult: 84 }));
    assert.strictEqual(idler.snapshot().health.state, 'rate-limited'); assert.strictEqual(idler.snapshot().health.reconnects, 2);
    c.emit('error', Object.assign(new Error('denied'), { eresult: 15 }));
    const bad = idler.snapshot().health; assert.strictEqual(bad.state, 'auth-required'); assert.strictEqual(bad.reconnects, 2);
    assert.ok(!JSON.stringify(idler.snapshot()).includes('REFRESH'));
});
