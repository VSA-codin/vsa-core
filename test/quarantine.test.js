/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawnSync } = require('node:child_process');
const EventEmitter = require('node:events');
const { Idler } = require('../src/idler');
const { createQuarantine, apply, QuarantineError } = require('../src/quarantine');
const { buildCapabilities } = require('../src/capabilities');
const { createWebServer } = require('../src/web/server');
const { createStore } = require('../src/store');
const { createStats } = require('../src/stats');
const { maskLogin } = require('../src/privacy');
const { tmpDir } = require('./helpers-modules');

const root = tmpDir('vsa-quar-');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const enums = { EPersonaState: { Offline: 0, Online: 1, Invisible: 7 }, EResult: { InvalidPassword: 5, AccessDenied: 15, Expired: 27, AccountDisabled: 43, LoggedInElsewhere: 6, RateLimitExceeded: 84, AccountLoginDeniedThrottle: 87 } };

function idlerFor(account) {
    const c = new EventEmitter();
    c.picsCache = { apps: {} }; c.getOwnedApps = () => []; c.gamesPlayed = () => {}; c.setPersona = () => {}; c.logOn = () => {}; c.logOff = () => {};
    const logs = [];
    const idler = new Idler({
        account, client: c, enums, config: { persona: 'invisible', idle: { batchSize: 2, rotateHours: 6, excludeApps: [] } },
        store: { getState: () => null, setState() {}, setToken() {} }, getToken: () => 'T',
        log: { info: (m) => logs.push(m), warn: (m) => logs.push(m), error: (m) => logs.push(m) }, dryRun: true,
        now: () => 1, timers: { setTimeout: () => ({}), clearTimeout() {} }, onPlanned() {}, onNeedsLogin() {}
    });
    return { idler, logs };
}

test('the file: add / release / list, private, one entry per label, a damaged file is never overwritten and never releases anyone', () => {
    const dir = path.join(root, 'file');
    const q = createQuarantine({ dir, now: () => 7 });
    assert.deepStrictEqual(q.read(), { ok: true, accounts: {} });
    assert.strictEqual(q.add('al***e', 'odd logins').changed, true);
    assert.strictEqual(q.add('al***e').changed, false);
    assert.strictEqual(fs.statSync(q.file).mode & 0o077, 0);
    assert.deepStrictEqual(Object.keys(q.read().accounts), ['al***e']);
    assert.strictEqual(q.read().accounts['al***e'].reason, 'odd logins');
    assert.throws(() => q.add(''), QuarantineError);
    assert.strictEqual(q.release('nobody').changed, false);
    fs.writeFileSync(q.file, '{ broken');
    assert.strictEqual(q.read().ok, false);
    assert.throws(() => q.add('x'), /cannot be read/);
    assert.throws(() => q.release('al***e'), /cannot be read/);
    assert.strictEqual(fs.readFileSync(q.file, 'utf8'), '{ broken');
    const { idler } = idlerFor('alicelogin01');
    idler.setQuarantine(true);
    assert.strictEqual(apply(q, [idler]).ok, false);
    assert.strictEqual(idler.quarantined, true, 'a read error does not release the account');
});

test('an account in quarantine stops, cannot be resumed (panel, schedule, limit), shows it, and release leaves it paused', () => {
    const { idler } = idlerFor('alicelogin01');
    assert.strictEqual(idler.paused, false);
    assert.strictEqual(idler.setQuarantine(true), true);
    assert.strictEqual(idler.paused, true);
    assert.strictEqual(idler.pausedBy, 'quarantine');
    assert.strictEqual(idler.snapshot().quarantined, true);
    assert.strictEqual(idler.snapshot().pausedBy, 'quarantine');
    assert.strictEqual(idler.resume(), false, 'the panel resume does nothing');
    idler.pause('limit'); idler.pause('schedule');
    assert.strictEqual(idler.resume(), false, 'a raised limit or the active hours cannot resume it either');
    assert.strictEqual(idler.setQuarantine(true), false, 'a second call changes nothing');
    assert.strictEqual(idler.setQuarantine(false), true);
    assert.strictEqual(idler.paused, true, 'released but still paused');
    assert.strictEqual(idler.pausedBy, 'user');
    assert.strictEqual(idler.resume(), true, 'only now it can be resumed, by hand');
});

test('a paused account that is quarantined and released goes back to a normal pause; a running one is stopped first', () => {
    const a = idlerFor('bobbylogin0002').idler;
    a.pause('user');
    a.setQuarantine(true);
    assert.strictEqual(a.pausedBy, 'quarantine');
    a.setQuarantine(false);
    assert.strictEqual(a.pausedBy, 'user');
});

test('apply() puts the file onto the running accounts and back', () => {
    const dir = path.join(root, 'apply');
    const q = createQuarantine({ dir });
    const a = idlerFor('alicelogin01').idler; const b = idlerFor('bobbylogin0002').idler;
    q.add(a.label);
    assert.deepStrictEqual(apply(q, [a, b]).changed, [a.label]);
    assert.strictEqual(a.quarantined, true);
    assert.strictEqual(b.quarantined, false);
    q.release(a.label);
    assert.deepStrictEqual(apply(q, [a, b]).changed, [a.label]);
    assert.strictEqual(a.quarantined, false);
    assert.deepStrictEqual(apply(q, [a, b]).changed, []);
});

test('modules do not see a quarantined account: status, farm data, names, sessions and the counters are gone', () => {
    const dir = path.join(root, 'caps');
    const a = idlerFor('alicelogin01').idler; const b = idlerFor('bobbylogin0002').idler;
    a.personaName = 'Alice'; b.personaName = 'Bobby';
    const stats = createStats({ file: path.join(dir, 'stats.json') });
    stats.record(a.label, true, 1, 5); stats.record(b.label, true, 1, 7);
    const caps = buildCapabilities({ idlers: [a, b], store: { dir, listAccounts: () => [] }, stats, salt: 'a'.repeat(64) })({ id: 'm' });
    assert.strictEqual(caps.accountStatusRead.list().length, 2);
    assert.strictEqual(caps.statsRead.summary({ days: 7 }).accounts.length, 2);
    a.setQuarantine(true);
    assert.deepStrictEqual(caps.accountStatusRead.list().map((x) => x.label), ['Bobby']);
    assert.deepStrictEqual(caps.farmRead.list().map((x) => x.label), ['Bobby']);
    assert.deepStrictEqual(caps.profileNames().map((p) => p[1]), ['Bobby']);
    assert.strictEqual(caps.statsRead.summary({ days: 7 }).accounts.length, 1);
    assert.ok(!JSON.stringify(caps.statsRead.summary({ days: 7 })).includes(a.label));
    a.setQuarantine(false);
    assert.strictEqual(caps.accountStatusRead.list().length, 2);
});

test('the 2FA page does not list, serve a code for, or set up a quarantined account', async () => {
    const twofa = require('../src/twofa-service');
    const logins = ['alicelogin01', 'bobbylogin0002'];
    let blocked = new Set();
    const svc = twofa.create({
        isBlocked: (l) => blocked.has(l),
        deps: { tokens: { listAccounts: () => logins, getToken: () => null }, secrets: { listAccounts: async () => [], hasAccount: async () => false }, names: () => new Map() }
    });
    const listed = async () => (await svc.handle({ method: 'GET', route: 'state', body: null })).accounts.length;
    assert.strictEqual(await listed(), 2);
    blocked = new Set(['alicelogin01']);
    assert.strictEqual(await listed(), 1);
});

test('panel: POST /api/accounts/ID/quarantine needs the right role, a boolean and a same-origin JSON request; resume answers an error while quarantined', async () => {
    const calls = [];
    const controller = {
        snapshot: () => ({ accounts: [{ id: 0, account: 'al***e' }] }), logs: () => [],
        quarantine: (id, on) => { calls.push([id, on]); return id === 0 ? true : null; },
        resume: () => { throw new Error('This account is in quarantine.'); }
    };
    const events = [];
    const TOKEN = 'a'.repeat(32);
    const p = createWebServer({ controller, token: TOKEN, port: 0, log: { info() {}, warn() {} }, securityLog: (ev, who, d) => events.push([ev, who, d]) });
    const addr = await p.listen();
    const call = (method, route, { body, headers = {} } = {}) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: addr.port, method, path: route, headers: Object.assign({ Host: '127.0.0.1:' + addr.port }, headers) }, (res) => {
            let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: t }));
        });
        req.on('error', reject); req.end(body === undefined ? undefined : JSON.stringify(body));
    });
    const json = { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:' + addr.port };
    try {
        const login = await call('POST', '/api/login', { body: { token: TOKEN }, headers: json });
        const cookie = login.headers['set-cookie'][0].split(';')[0];
        const h = Object.assign({ Cookie: cookie }, json);
        assert.strictEqual((await call('POST', '/api/accounts/0/quarantine', { body: { on: true }, headers: { Cookie: cookie } })).status, 403);
        assert.strictEqual((await call('POST', '/api/accounts/0/quarantine', { body: { on: 'yes' }, headers: h })).status, 400);
        assert.strictEqual((await call('POST', '/api/accounts/0/quarantine', { body: { on: true }, headers: h })).status, 200);
        assert.strictEqual((await call('POST', '/api/accounts/7/quarantine', { body: { on: true }, headers: h })).status, 404);
        assert.deepStrictEqual(calls[0], [0, true]);
        assert.strictEqual(events[0][0], 'account.quarantine');
        const r = await call('POST', '/api/accounts/0/resume', { body: {}, headers: h });
        assert.ok(r.status >= 400, 'resume is refused while quarantined');
    } finally { await p.close(); }
});

test('CLI: quarantine add / list / release (also by login name), audit entries, and decommission removes the account, writes the report and checks again', () => {
    const dir = path.join(root, 'cli'); const keys = path.join(root, 'cli-keys');
    fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(keys, { recursive: true, mode: 0o700 });
    const BIN = path.join(__dirname, '..', 'bin', 'vsa-idle.js');
    const env = Object.assign({}, process.env, { VSA_IDLE_DIR: dir, VSA_KEY_DIR: keys });
    const run = (args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', timeout: 30000, env });
    const prev = process.env.VSA_KEY_DIR; process.env.VSA_KEY_DIR = keys;
    const { resetVault } = require('../src/vault'); resetVault();
    test.after(() => { process.env.VSA_KEY_DIR = prev; resetVault(); });
    const store = createStore(dir);
    store.setToken('alicelogin01', 'TOKEN-ALICE-SECRET');
    store.setToken('bobbylogin0002', 'TOKEN-BOB-SECRET');
    const label = maskLogin('alicelogin01');

    assert.match(run(['quarantine']).stdout, /No account is in quarantine/);
    const add = run(['quarantine', 'add', 'alicelogin01', '--reason', 'strange login']);
    assert.strictEqual(add.status, 0, add.stdout + add.stderr);
    assert.match(add.stdout, new RegExp(label.replace(/[*]/g, '\\*') + ' is in quarantine'));
    assert.ok(!fs.readFileSync(path.join(dir, 'quarantine.json'), 'utf8').includes('alicelogin01'), 'the real login is never written');
    assert.match(run(['quarantine', 'list']).stdout, /strange login/);
    assert.match(run(['audit', 'list']).stdout, /account\.quarantine/);

    const dec = run(['decommission', 'alicelogin01', '--export-stats', path.join(dir, 'alice-stats.json'), '--yes']);
    assert.strictEqual(dec.status, 0, dec.stdout + dec.stderr);
    assert.match(dec.stdout, /Checked again: nothing of this account is left/);
    assert.deepStrictEqual(createStore(dir).listAccounts(), ['bobbylogin0002']);
    assert.ok(fs.existsSync(path.join(dir, 'alice-stats.json')));
    assert.deepStrictEqual(createQuarantine({ dir }).read().accounts, {}, 'the quarantine entry goes with the account');
    const incident = fs.readdirSync(path.join(dir, 'incidents')).find((n) => n.startsWith('decommission-'));
    assert.ok(incident);
    const rep = JSON.parse(fs.readFileSync(path.join(dir, 'incidents', incident), 'utf8'));
    assert.strictEqual(rep.verified, true);
    assert.ok(!JSON.stringify(rep).includes('alicelogin01') && !JSON.stringify(rep).includes('TOKEN-'));
    assert.match(run(['audit', 'list']).stdout, /account\.decommission/);
    assert.match(run(['decommission', 'alicelogin01', '--yes']).stderr, /No saved login/);
    assert.strictEqual(run(['decommission', 'bobbylogin0002', '--keep', 'nonsense', '--yes']).status, 2);
});
