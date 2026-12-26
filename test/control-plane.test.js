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
const cp = require('../src/control-plane');

const ROOT = path.join(__dirname, '..');
const engine = (extra = {}) => Object.assign({
    snapshot: () => ({ accounts: [{ label: 'al***e', state: 'idle' }] }),
    stats: (d) => ({ days: d }),
    updateSettings: (p) => p,
    pause: (id) => id === 0 ? true : null,
    vaultKey: () => 'SECRET-KEY-MATERIAL',
    internalSecret: 'x'
}, extra);

test('only the contract exists: engine members outside it are invisible, late-added methods appear, the object is read only', () => {
    const e = engine();
    const api = cp.createControlApi(e);
    assert.strictEqual(typeof api.snapshot, 'function');
    assert.strictEqual(api.vaultKey, undefined);
    assert.strictEqual(api.internalSecret, undefined);
    assert.strictEqual(api.removeAccount, undefined, 'a contract method the engine does not have');
    e.removeAccount = () => true;
    assert.strictEqual(typeof api.removeAccount, 'function', 'resolved at call time');
    assert.throws(() => { api.snapshot = () => 'evil'; }, /read only/);
    assert.throws(() => { delete api.snapshot; }, /read only/);
    assert.ok(!api.controlApi.methods().includes('vaultKey'));
    assert.strictEqual(api.controlApi.version, 1);
    assert.strictEqual(api.apiData, undefined);
    const withData = cp.createControlApi(engine({ apiData: { status: () => ({ api: 'v1' }), accounts: () => [], stats: (d) => d, vaultDump: () => 'x' } }));
    assert.deepStrictEqual(withData.apiData.status(), { api: 'v1' });
    assert.strictEqual(withData.apiData.vaultDump, undefined);
});

test('arguments are checked before the engine sees them: types, ranges, sizes, prototype-pollution keys, too many arguments', () => {
    let seen = 0;
    const api = cp.createControlApi(engine({ stats: () => { seen++; return {}; }, updateSettings: () => { seen++; return {}; }, quarantine: () => { seen++; return true; }, forgetRun: async () => { seen++; return {}; } }));
    for (const bad of [0, 91, 1.5, '7', null, undefined]) assert.throws(() => api.stats(bad), (e) => e.status === 400 && e.code === 'BAD_ARGUMENT');
    assert.throws(() => api.stats(7, 8), /Too many arguments/);
    assert.throws(() => api.updateSettings('x'), /Bad argument 1/);
    assert.throws(() => api.updateSettings(null), /Bad argument 1/);
    assert.throws(() => api.updateSettings([1]), /Bad argument 1/);
    assert.throws(() => api.updateSettings(JSON.parse('{"__proto__":{"admin":true}}')), /Bad argument 1/);
    assert.throws(() => api.updateSettings({ a: { constructor: 1 } }), /Bad argument 1/);
    assert.throws(() => api.updateSettings({ big: 'x'.repeat(70000) }), /Bad argument 1/);
    assert.throws(() => api.updateSettings(Object.create({ inherited: 1 })), /Bad argument 1/);
    let deep = {}; let cur = deep; for (let i = 0; i < 10; i++) { cur.n = {}; cur = cur.n; }
    assert.throws(() => api.updateSettings(deep), /Bad argument 1/);
    assert.throws(() => api.forgetRun(0, 'x', 'not-an-array'), /Bad argument 3/);
    assert.throws(() => api.quarantine(1000, true), /Bad argument 1/);
    assert.strictEqual(seen, 0, 'the engine was never called with a bad argument');
    api.stats(7); api.updateSettings({ idle: { a: 1 } }); api.quarantine(2, false);
    assert.strictEqual(seen, 3);
    assert.strictEqual(api.controlApi.counters().refusedArguments, 17);
});

test('answers are copies (the panel cannot change engine state) and values shaped like secrets are removed and counted, with an event', () => {
    const state = { accounts: [{ label: 'al***e' }] };
    const events = [];
    const jwt = 'eyJhbGciOiJFZERTQSJ9.eyJpc3MiOiJzdGVhbSJ9.c2lnbmF0dXJlLWJ5dGVz';
    const api = cp.createControlApi(engine({ snapshot: () => state, settings: () => ({ ok: 'fine', nested: [{ t: jwt }, 'vsa-enc1.AAAABBBB', 'vsa_' + 'A'.repeat(43)] }) }), { onEvent: (n, d) => events.push([n, d]) });
    const a = api.snapshot();
    a.accounts[0].label = 'CHANGED';
    assert.strictEqual(state.accounts[0].label, 'al***e');
    assert.notStrictEqual(a, state);
    const s = api.settings();
    assert.deepStrictEqual(s, { ok: 'fine', nested: [{ t: '[removed]' }, '[removed]', '[removed]'] });
    assert.strictEqual(api.controlApi.counters().secretShapedValuesRemoved, 3);
    assert.deepStrictEqual(events, [['controlplane.secret-shaped-value', { count: 3 }]]);
    assert.ok(!JSON.stringify(s).includes('eyJ'));
    const odd = cp.createControlApi(engine({ report: () => ({ f: () => 1, n: NaN }) }));
    assert.deepStrictEqual(odd.report(), { n: null });
    assert.throws(() => cp.createControlApi(engine({ report: () => { const c = {}; c.c = c; return c; } })).report(), (e) => e.code === 'BAD_ANSWER' && e.status === 502);
    assert.throws(() => cp.createControlApi(engine({ report: () => 'x'.repeat(5 * 1024 * 1024) })).report(), (e) => e.code === 'TOO_BIG');
});

test('errors leave as message + status + code only: no stack, no engine object, an odd status becomes 500, the message is cut', async () => {
    const boom = Object.assign(new Error('Invalid config: no such account'), { status: 409, code: 'STALE', engineObject: { vault: 1 } });
    const api = cp.createControlApi(engine({ snapshot: () => { throw boom; }, logs: () => { throw Object.assign(new Error('x'.repeat(1000)), { status: 99999 }); }, report: async () => { throw new Error('async failure'); } }));
    try { api.snapshot(); assert.fail('should throw'); } catch (e) {
        assert.strictEqual(e.message, 'Invalid config: no such account');
        assert.strictEqual(e.status, 409);
        assert.strictEqual(e.code, 'STALE');
        assert.strictEqual(e.stack, undefined);
        assert.strictEqual(e.engineObject, undefined);
        assert.notStrictEqual(e, boom);
    }
    try { api.logs(); } catch (e) { assert.strictEqual(e.status, 500); assert.strictEqual(e.message.length, 300); }
    await assert.rejects(() => api.report(), (e) => e.message === 'async failure' && e.status === 500 && e.stack === undefined);
    assert.strictEqual(api.controlApi.counters().errors, 3);
});

test('slow calls: a time limit answers 504 without cancelling the engine, an answer after the limit is ignored, in-flight calls are bounded, sync calls keep working', async () => {
    const timers = [];
    const fake = (fn, ms) => { const t = { fn, ms, off: false, unref() {} }; timers.push(t); return t; };
    const resolvers = [];
    const api = cp.createControlApi(engine({ sendBackupNow: () => new Promise((r) => resolvers.push(r)), removeAccount: () => new Promise((r) => resolvers.push(r)), art: async () => Buffer.from([1, 2, 3]), avatar: async () => 'not a buffer' }), { setTimer: fake, clearTimer: (t) => { t.off = true; }, timeoutMs: 1000, longTimeoutMs: 5000 });
    const p = api.sendBackupNow();
    assert.strictEqual(timers[0].ms, 5000, 'long call');
    timers[0].fn();
    await assert.rejects(p, (e) => e.status === 504 && e.code === 'TIMEOUT');
    resolvers[0]({ late: true }); // too late: ignored, no crash
    assert.strictEqual(api.controlApi.counters().timeouts, 1);
    assert.strictEqual(api.controlApi.counters().inFlight, 0);
    const pending = [];
    for (let i = 0; i < cp.MAX_IN_FLIGHT; i++) pending.push(api.sendBackupNow());
    assert.throws(() => api.sendBackupNow(), (e) => e.status === 503 && e.code === 'BUSY');
    resolvers.slice(1).forEach((r) => r({ ok: true }));
    assert.deepStrictEqual(await pending[0], { ok: true });
    await Promise.all(pending);
    assert.strictEqual(api.controlApi.counters().inFlight, 0);
    const img = await api.art(5);
    assert.ok(Buffer.isBuffer(img) && img.length === 3);
    await assert.rejects(() => api.avatar(0), (e) => e.code === 'BAD_ANSWER');
    assert.strictEqual(api.snapshot().accounts.length, 1);
});

function webFiles() { return fs.readdirSync(path.join(ROOT, 'src', 'web')).filter((f) => f.endsWith('.js')).map((f) => path.join(ROOT, 'src', 'web', f)); }

test('contract drift: every engine member the panel code uses is in the contract, and the panel code does not require the Vault, the data store or the recovery code directly', () => {
    const used = new Set();
    for (const f of webFiles()) for (const m of fs.readFileSync(f, 'utf8').matchAll(/\bcontroller\.([a-zA-Z0-9]+)/g)) used.add(m[1]);
    used.delete('controlApi');
    for (const n of used) assert.ok(Object.prototype.hasOwnProperty.call(cp.CONTRACT, n) || n === 'apiData', 'the panel uses controller.' + n + ' which is not in the contract');
    assert.ok(Object.prototype.hasOwnProperty.call(cp.CONTRACT, 'pause') && Object.prototype.hasOwnProperty.call(cp.CONTRACT, 'resume'), 'controller[...] in server.js');
    for (const f of webFiles()) {
        const text = fs.readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '');
        assert.ok(!/require\(\s*'\.\.\/(vault|store|recovery-key|keys|config-secrets)'\s*\)/.test(text), path.basename(f) + ' requires the Vault or the store');
    }
});

test('ratchet: the set of program files reachable from the panel code is written down; a new one must be looked at (the Vault module is reachable through the sandbox/config code today, and that is stated in docs/CONTROL-PLANE.md)', () => {
    const seen = new Set();
    const walk = (f) => {
        if (seen.has(f)) return; seen.add(f);
        let t; try { t = fs.readFileSync(f, 'utf8'); } catch (e) { return; }
        for (const m of t.replace(/\/\/.*$/gm, '').matchAll(/require\(\s*'(\.[^']+)'\s*\)/g)) {
            let p = path.resolve(path.dirname(f), m[1]);
            if (fs.existsSync(p + '.js')) p += '.js'; else if (fs.existsSync(path.join(p, 'index.js'))) p = path.join(p, 'index.js');
            walk(p);
        }
    };
    webFiles().forEach(walk);
    const reachable = [...seen].map((f) => path.relative(ROOT, f).split(path.sep).join('/')).filter((f) => f.startsWith('src/')).sort();
    const KNOWN = ['src/api-tokens.js', 'src/api-v1.js', 'src/atomic-write.js', 'src/bundled-modules.js', 'src/circuit-breaker.js', 'src/config-secrets.js', 'src/config.js', 'src/control-plane.js', 'src/flow.js', 'src/ipc-protocol.js', 'src/jit.js', 'src/module-host.js', 'src/module-limits.js', 'src/module-scan.js', 'src/network-broker.js', 'src/network-guard.js', 'src/notify-channels.js', 'src/paths.js', 'src/proc-metrics.js', 'src/redact.js', 'src/sandbox-provider.js', 'src/trusted-time.js', 'src/vault.js', 'src/web/audit.js', 'src/web/auth.js', 'src/web/module-frame.js', 'src/web/modules.js', 'src/web/roles.js', 'src/web/server.js', 'src/web/users.js'];
    assert.deepStrictEqual(reachable, KNOWN);
});

test('panel route /api/control-api: sign-in required, GET only, shows version, methods and counters; the CLI describes the interface and its limits', async () => {
    const { createWebServer } = require('../src/web/server');
    const TOKEN = 'c'.repeat(32);
    const p = createWebServer({ controller: engine(), token: TOKEN, port: 0, log: { info() {}, warn() {} } });
    const addr = await p.listen();
    const call = (method, route, headers = {}, body) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: addr.port, method, path: route, headers: Object.assign({ Host: '127.0.0.1:' + addr.port }, headers) }, (res) => { let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: t })); });
        req.on('error', reject); req.end(body === undefined ? undefined : JSON.stringify(body));
    });
    try {
        assert.strictEqual((await call('GET', '/api/control-api')).status, 401);
        const json = { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:' + addr.port };
        const login = await call('POST', '/api/login', json, { token: TOKEN });
        const h = { Cookie: login.headers['set-cookie'][0].split(';')[0] };
        const ok = JSON.parse((await call('GET', '/api/control-api', h)).text);
        assert.strictEqual(ok.version, 1);
        assert.ok(ok.methods.includes('snapshot') && !ok.methods.includes('vaultKey'));
        assert.strictEqual(typeof ok.counters.calls, 'number');
        assert.strictEqual((await call('POST', '/api/control-api', Object.assign({}, h, json), {})).status, 405);
    } finally { await p.close(); }
    const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'vsa-idle.js'), 'control-api'], { encoding: 'utf8', timeout: 30000 });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /Control API version 1/);
    assert.match(r.stdout, /NOT separated: the panel and the engine still run in one process/);
    assert.strictEqual(JSON.parse(spawnSync(process.execPath, [path.join(ROOT, 'bin', 'vsa-idle.js'), 'control-api', '--json'], { encoding: 'utf8' }).stdout).version, 1);
});
