'use strict';

// Owner: VSA | Discord: ._vsa
const test = require('node:test');
const assert = require('node:assert');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createStore } = require('../src/store');
const { createWatchdog } = require('../src/watchdog');
const { Idler } = require('../src/idler');
const backup = require('../src/backup');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-heal-'));
const quiet = () => { const orig = console.error; console.error = () => {}; return () => { console.error = orig; }; };

test('a damaged state file is replaced by the previous good copy and kept aside', () => {
    const dir = tmp();
    const store = createStore(dir);
    store.setToken('alpha', 'TOKEN-A');
    store.setToken('beta', 'TOKEN-B'); // now tokens.json.prev holds alpha only
    fs.writeFileSync(path.join(dir, 'tokens.json'), '{"alpha": "TOK');
    const restore = quiet();
    try { assert.deepStrictEqual(store.listAccounts(), ['alpha']); } finally { restore(); }
    assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('tokens.json.damaged-')));
    assert.strictEqual(store.getToken('alpha'), 'TOKEN-A');
});

test('a damaged file without a copy gives the empty fallback instead of an error', () => {
    const dir = tmp();
    const store = createStore(dir);
    fs.writeFileSync(path.join(dir, 'state.json'), 'garbage');
    const restore = quiet();
    try { assert.strictEqual(store.getState('alpha'), null); } finally { restore(); }
});

test('purge also removes safety copies and damaged files', () => {
    const dir = tmp();
    const store = createStore(dir);
    store.setToken('alpha', 'A');
    store.setToken('beta', 'B');
    fs.writeFileSync(path.join(dir, 'tokens.json.damaged-1'), 'x');
    store.purge();
    assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => f.startsWith('tokens')), []);
});

test('backups skip the safety copies', () => {
    for (const n of ['tokens.json.prev', 'config.json.last-good', 'state.json.damaged-123', 'config.json.broken-9']) assert.ok(backup.isLeftover(n), n);
    assert.ok(!backup.isLeftover('tokens.json'));
});

test('watchdog does nothing without systemd', () => {
    const dog = createWatchdog({ env: {}, getHealth: () => [], log: {} });
    assert.strictEqual(dog.active, false);
});

test('watchdog signals while healthy and stops after the grace time with no account online', () => {
    let clock = 0;
    const sent = [];
    const logs = [];
    let health = [{ expected: true, up: true }];
    const dog = createWatchdog({
        env: { NOTIFY_SOCKET: '/run/x', WATCHDOG_USEC: '180000000' },
        exec: (cmd, args) => sent.push([cmd, args.join(' ')]),
        setIntervalFn: () => ({ unref() {} }),
        now: () => clock, startedAt: 0, graceMs: 20 * 60 * 1000,
        getHealth: () => health, log: { warn: (m) => logs.push(m) }
    });
    assert.strictEqual(dog.active, true);
    assert.strictEqual(dog.everyMs, 60000);
    assert.deepStrictEqual(sent, [['systemd-notify', 'WATCHDOG=1']]);

    health = [{ expected: true, up: false }, { expected: false, up: false }];
    clock = 25 * 60 * 1000;
    assert.strictEqual(dog.tick(), true, 'the grace time starts at the first bad check');
    clock += 19 * 60 * 1000;
    assert.strictEqual(dog.tick(), true);
    clock += 2 * 60 * 1000;
    assert.strictEqual(dog.tick(), false);
    assert.strictEqual(logs.length, 1);

    health = [{ expected: true, up: true }];
    assert.strictEqual(dog.tick(), true, 'recovers by itself when an account comes back');
});

test('watchdog does not punish accounts that are not meant to be online', () => {
    let clock = 99 * 3600 * 1000;
    const dog = createWatchdog({
        env: { NOTIFY_SOCKET: '/run/x', WATCHDOG_USEC: '60000000' }, exec: () => {}, setIntervalFn: () => ({ unref() {} }),
        now: () => clock, startedAt: 0, getHealth: () => [{ expected: false, up: false }], log: { warn() {} }
    });
    clock += 3600 * 1000;
    assert.strictEqual(dog.tick(), true);
});

const enums = { EPersonaState: { Online: 1, Invisible: 7 }, EResult: { InvalidPassword: 5, AccessDenied: 15, Expired: 27, AccountDisabled: 43, LoggedInElsewhere: 6, RateLimitExceeded: 84, AccountLoginDeniedThrottle: 87 } };

function idlerHarness() {
    const client = new EventEmitter();
    client.calls = [];
    client.picsCache = { apps: { 1: { appinfo: { common: { type: 'game' } } }, 2: { appinfo: { common: { type: 'game' } } } } };
    client.getOwnedApps = () => [1, 2];
    client.gamesPlayed = (a) => client.calls.push(['gamesPlayed', a]);
    client.setPersona = () => {};
    client.logOn = () => client.calls.push(['logOn']);
    client.logOff = () => client.calls.push(['logOff']);
    const timers = { list: [], setTimeout: (fn, ms) => { const t = { fn, ms }; timers.list.push(t); return t; }, clearTimeout() {} };
    const logs = [];
    let clock = 1000000;
    const idler = new Idler({
        account: 'alpha', client, enums,
        config: { persona: 'invisible', idle: { batchSize: 2, rotateHours: 6, excludeApps: [] } },
        store: { getState: () => null, setState() {}, setToken() {} }, getToken: () => 'T',
        log: { info: (m) => logs.push(m), warn: (m) => logs.push(m), error: (m) => logs.push(m) },
        now: () => clock, timers
    });
    return { client, idler, logs, timers, tick: (ms) => { clock += ms; } };
}

test('after a reconnect the games are sent to Steam again', () => {
    const h = idlerHarness();
    h.idler.start();
    h.client.emit('loggedOn');
    h.client.emit('ownershipCached');
    h.client.calls.length = 0;
    h.client.emit('disconnected', 0, 'x');
    h.client.emit('loggedOn');
    assert.deepStrictEqual(h.client.calls.filter((c) => c[0] === 'gamesPlayed'), [['gamesPlayed', [1, 2]]]);
});

test('a login that never finishes is started again after 15 minutes, once', () => {
    const h = idlerHarness();
    h.idler.start();
    h.client.calls.length = 0;
    assert.strictEqual(h.idler.checkStuck(), false);
    h.tick(16 * 60 * 1000);
    assert.strictEqual(h.idler.checkStuck(), true);
    assert.deepStrictEqual(h.client.calls.map((c) => c[0]), ['logOff'], 'the log-off first; logging on in the same moment is refused by Steam');
    const login = h.timers.list[h.timers.list.length - 1];
    assert.strictEqual(login.ms, 3000);
    login.fn();
    assert.deepStrictEqual(h.client.calls.map((c) => c[0]), ['logOff', 'logOn']);
    assert.strictEqual(h.idler.checkStuck(), false, 'the 15 minutes start again');
    assert.deepStrictEqual(h.idler.health(), { expected: true, up: false });
});

test('an account that needs a new login is never retried by the stuck check', () => {
    const h = idlerHarness();
    h.idler.start();
    h.client.emit('error', { eresult: 5, message: 'bad' });
    h.tick(60 * 60 * 1000);
    assert.strictEqual(h.idler.checkStuck(), false);
    assert.strictEqual(h.idler.health().expected, false);
});

test('a broken config.json is replaced by the last working one at start', () => {
    const dir = tmp();
    const cfg = path.join(dir, 'config.json');
    fs.writeFileSync(cfg, JSON.stringify({ ui: { language: 'pl' } }));
    fs.writeFileSync(path.join(dir, 'tokens.json'), '{}');
    const run = () => spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'vsa-idle.js'), 'run', '--dry-run'], { env: Object.assign({}, process.env, { VSA_IDLE_DIR: dir }), encoding: 'utf8' });
    run(); // a good load makes config.json.last-good
    assert.ok(fs.existsSync(cfg + '.last-good'));
    fs.writeFileSync(cfg, '{ this is not json');
    const out = run();
    assert.match(out.stdout + out.stderr, /last working version was put back/);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(cfg, 'utf8')), { ui: { language: 'pl' } });
    assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('config.json.broken-')));
});

test('a game list that never arrives makes the account sign in again after 15 minutes, then at most every 30 minutes', () => {
    const h = idlerHarness();
    h.client.getOwnedApps = () => { throw new Error('not cached yet'); };
    h.idler.start();
    h.client.emit('loggedOn');
    h.client.calls.length = 0;
    const fire = () => { const t = h.timers.list[h.timers.list.length - 1]; h.timers.list.length = 0; t.fn(); };
    for (let i = 0; i < 4; i++) { h.tick(2 * 60 * 1000); fire(); }
    assert.deepStrictEqual(h.client.calls.map((c) => c[0]), [], 'no new login before 15 minutes');
    h.tick(10 * 60 * 1000);
    fire();
    assert.deepStrictEqual(h.client.calls.map((c) => c[0]), ['logOff']);
    fire(); // the login that follows 3 s later
    assert.deepStrictEqual(h.client.calls.map((c) => c[0]), ['logOff', 'logOn']);
    assert.ok(h.logs.some((l) => /no game list after/.test(l)));

    h.client.calls.length = 0;
    h.client.emit('loggedOn'); // the new login, still no list
    for (let i = 0; i < 3; i++) { h.tick(6 * 60 * 1000); fire(); }
    assert.deepStrictEqual(h.client.calls.filter((c) => c[0] === 'logOn'), [], 'not again within 30 minutes');
    for (let i = 0; i < 4; i++) {
        h.tick(6 * 60 * 1000);
        fire();
        if (!h.idler.loggedIn) { fire(); h.client.emit('loggedOn'); } // the login 3 s later, then what Steam does after it
    }
    assert.deepStrictEqual(h.client.calls.filter((c) => c[0] === 'logOn').length, 1, 'again after 30 minutes');
});

test('while the game list is missing, the retries do not read the card drops again and again', async () => {
    const h = idlerHarness();
    let fetches = 0;
    h.idler.fetchBadges = async () => { fetches++; return { badges: [], pages: 1, rows: 0 }; };
    h.idler.config = Object.assign({}, h.idler.config, { farm: { enabled: true, simultaneous: 3, recheckMinutes: 15 } });
    h.idler.cookies = ['sessionid=a'];
    h.client.steamID = { getSteamID64: () => '76561190000000000' };
    let ready = false;
    const real = h.client.getOwnedApps;
    h.client.getOwnedApps = () => { if (!ready) throw new Error('not cached yet'); return real(); };
    h.idler.start();
    h.client.emit('loggedOn');
    await new Promise((r) => setImmediate(r));
    for (let i = 0; i < 3; i++) { h.timers.list.pop().fn(); await new Promise((r) => setImmediate(r)); }
    assert.strictEqual(fetches, 0, 'no card-drop lookup while the list is missing');
    ready = true;
    h.timers.list.pop().fn();
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(fetches, 1);
    assert.strictEqual(h.idler.mode, 'idling');
});

test('a login that Steam refuses to start ("Already logged on") is tried again after 10 seconds, not given up', () => {
    const h = idlerHarness();
    let refuse = true;
    h.client.logOn = () => { h.client.calls.push(['logOn']); if (refuse) throw new Error('Already logged on, cannot log on again'); };
    h.idler.start();
    assert.ok(h.logs.some((l) => /could not start the login/.test(l)));
    const retry = h.timers.list[h.timers.list.length - 1];
    assert.strictEqual(retry.ms, 10000);
    refuse = false;
    retry.fn();
    assert.strictEqual(h.client.calls.filter((c) => c[0] === 'logOn').length, 2);
});
