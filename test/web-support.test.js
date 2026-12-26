/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const EventEmitter = require('node:events');
const { validate } = require('../src/config');
const { createStore } = require('../src/store');
const { createRing } = require('../src/log');
const { Idler } = require('../src/idler');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-idle-web-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('web config: off, loopback and port 8787 by default; bad values are rejected', () => {
    assert.deepStrictEqual(validate({}).web, { enabled: false, host: '127.0.0.1', port: 8787, allowedHosts: [], artwork: true, secureCookie: false, tls: null, behindTlsProxy: false, insecureHttp: false, rotateToken: true });
    assert.deepStrictEqual(validate({ web: { enabled: true, port: 9000, allowedHosts: ['Panel.Example.org'] } }).web,
        { enabled: true, host: '127.0.0.1', port: 9000, allowedHosts: ['panel.example.org'], artwork: true, secureCookie: false, tls: null, behindTlsProxy: false, insecureHttp: false, rotateToken: true });
    assert.strictEqual(validate({ web: { artwork: false } }).web.artwork, false);
    assert.throws(() => validate({ web: { artwork: 'yes' } }), /web\.artwork/);
    assert.throws(() => validate({ web: [] }), /"web"/);
    assert.throws(() => validate({ web: { enabled: 1 } }), /web\.enabled/);
    assert.throws(() => validate({ web: { host: '' } }), /web\.host/);
    assert.throws(() => validate({ web: { host: 'a b' } }), /web\.host/);
    assert.throws(() => validate({ web: { port: 80 } }), /web\.port/);
    assert.throws(() => validate({ web: { port: 70000 } }), /web\.port/);
    assert.throws(() => validate({ web: { allowedHosts: ['a.com:80'] } }), /allowedHosts/);
    assert.throws(() => validate({ web: { allowedHosts: [''] } }), /allowedHosts/);
});

test('web token: random, stable, private, rotatable, removed by purge', () => {
    const dir = path.join(tmp, 'wt');
    const s = createStore(dir);
    const a = s.getWebToken();
    assert.match(a, /^[0-9a-f]{64}$/);
    assert.strictEqual(s.getWebToken(), a);
    const b = s.getWebToken({ rotate: true });
    assert.notStrictEqual(a, b);
    assert.strictEqual(s.getWebToken(), b);
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(dir, 'web-token')).mode & 0o777, 0o600);
    fs.writeFileSync(path.join(dir, 'web-token'), 'garbage\n');
    assert.match(s.getWebToken(), /^[0-9a-f]{64}$/, 'a damaged file is replaced');
    assert.strictEqual(s.purge(), 1);
    assert.deepStrictEqual(fs.readdirSync(dir), []);
});

test('log ring keeps only the newest lines', () => {
    const r = createRing(3);
    ['a', 'b', 'c', 'd', 'e'].forEach((l) => r.push(l));
    assert.deepStrictEqual(r.lines(), ['c', 'd', 'e']);
    r.lines().push('x');
    assert.deepStrictEqual(r.lines(), ['c', 'd', 'e'], 'callers get a copy');
});

function idlerHarness() {
    const client = new EventEmitter();
    client.calls = [];
    client.picsCache = { apps: { 1: { appinfo: { common: { type: 'game' } } }, 2: { appinfo: { common: { type: 'game' } } } } };
    client.getOwnedApps = () => [1, 2];
    client.gamesPlayed = (a) => client.calls.push(['gamesPlayed', a]);
    client.setPersona = () => {};
    client.logOn = () => {};
    client.logOff = () => {};
    const timers = { list: [], setTimeout: (fn, ms) => { const t = { fn, ms }; timers.list.push(t); return t; }, clearTimeout: () => {} };
    const states = {};
    const idler = new Idler({
        account: 'vsampleaccount', client, enums: { EPersonaState: { Invisible: 7, Offline: 0, Online: 1 }, EResult: { InvalidPassword: 5, AccessDenied: 15, Expired: 27, AccountDisabled: 43 } },
        config: { persona: 'invisible', idle: { batchSize: 2, rotateHours: 6, excludeApps: [] }, farm: { enabled: false } },
        store: { getState: (a) => states[a] || null, setState: (a, s) => { states[a] = s; }, setToken() {} },
        getToken: () => 'T', log: { info() {}, warn() {}, error() {} }, now: () => 5000, timers
    });
    return { client, idler, timers };
}

test('snapshot shows masked name, status and what is playing, and nothing secret', () => {
    const h = idlerHarness();
    assert.strictEqual(h.idler.snapshot().status, 'queued', 'waits for its turn until started');
    h.idler.start();
    assert.strictEqual(h.idler.snapshot().status, 'connecting');
    h.client.emit('loggedOn');
    h.client.emit('ownershipCached');
    const snap = h.idler.snapshot();
    assert.strictEqual(snap.account, 'vs***t');
    assert.strictEqual(snap.status, 'online');
    assert.strictEqual(snap.mode, 'idling');
    assert.deepStrictEqual(snap.playing, [1, 2]);
    assert.deepStrictEqual(snap.batch, { index: 1, total: 1 });
    assert.ok(!JSON.stringify(snap).includes('vsampleaccount'));
    assert.ok(!JSON.stringify(snap).includes('"T"'));
});

test('pause stops playing and stays paused through events; resume plays again', () => {
    const h = idlerHarness();
    h.idler.start();
    h.client.emit('loggedOn');
    h.client.emit('ownershipCached');
    assert.strictEqual(h.idler.pause(), true);
    assert.strictEqual(h.idler.pause(), false);
    assert.deepStrictEqual(h.client.calls[h.client.calls.length - 1], ['gamesPlayed', []]);
    assert.strictEqual(h.idler.snapshot().status, 'paused');

    h.client.emit('ownershipCached');
    h.client.emit('playingState', true, 570);
    h.client.emit('playingState', false, 0);
    assert.strictEqual(h.client.calls.filter((c) => c[0] === 'gamesPlayed').length, 2, 'no new game was started while paused');
    assert.strictEqual(h.idler.snapshot().status, 'paused');

    assert.strictEqual(h.idler.resume(), true);
    assert.strictEqual(h.idler.resume(), false);
    assert.deepStrictEqual(h.client.calls[h.client.calls.length - 1], ['gamesPlayed', [1, 2]]);
    assert.strictEqual(h.idler.snapshot().status, 'online');
});

test('a stopped idler cannot be paused or resumed, and needs-login is reported', () => {
    const h = idlerHarness();
    h.idler.start();
    h.idler.stop();
    assert.strictEqual(h.idler.pause(), false);
    assert.strictEqual(h.idler.snapshot().status, 'stopped');

    const h2 = idlerHarness();
    h2.idler.start();
    h2.client.emit('error', Object.assign(new Error('x'), { eresult: 5 }));
    assert.strictEqual(h2.idler.snapshot().status, 'needs-login');
});

test('web.secureCookie must be true or false', () => {
    assert.strictEqual(validate({ web: { secureCookie: true } }).web.secureCookie, true);
    assert.strictEqual(validate({}).web.secureCookie, false);
    assert.throws(() => validate({ web: { secureCookie: 'yes' } }), /secureCookie/);
});
