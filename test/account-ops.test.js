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
const { createOperations, readHistory, OperationError, clashes } = require('../src/account-ops');
const { tmpDir } = require('./helpers-modules');

const root = tmpDir('vsa-ops-');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const gate = () => { let open; const p = new Promise((r) => { open = r; }); return { p, open }; };
const noSleep = () => Promise.resolve();

test('conflict rules: destructive kinds clash with everything, exclusive ones with each other, a read kind only with destructive ones', () => {
    assert.strictEqual(clashes('forget', 'twofa.code'), true);
    assert.strictEqual(clashes('twofa.begin', 'twofa.finish'), true);
    assert.strictEqual(clashes('twofa.begin', 'login'), true);
    assert.strictEqual(clashes('twofa.code', 'twofa.begin'), false);
    assert.strictEqual(clashes('twofa.code', 'twofa.code'), true);
    assert.strictEqual(clashes('remove', 'login'), true);
});

test('one account: a clashing operation is refused with the kind that blocks it; another account is not affected; the result and the refusal are in the history', async () => {
    const ops = createOperations({});
    const g = gate();
    const first = ops.run({ account: 'al***e', kind: 'twofa.begin', fn: async () => { await g.p; return 'started'; } });
    await assert.rejects(() => ops.run({ account: 'al***e', kind: 'twofa.finish', fn: async () => 'x' }), (e) => e instanceof OperationError && e.code === 'busy' && e.status === 429 && /twofa\.begin/.test(e.message));
    assert.strictEqual(await ops.run({ account: 'bo***y', kind: 'twofa.begin', fn: async () => 'other account' }), 'other account');
    assert.strictEqual(ops.pending().length, 1);
    g.open();
    assert.strictEqual(await first, 'started');
    const kinds = ops.recent(10).map((h) => h.kind + ':' + h.status);
    assert.ok(kinds.includes('twofa.begin:done') && kinds.includes('twofa.finish:refused'));
    assert.strictEqual(ops.pending().length, 0);
});

test('wait: true queues behind the running operation in order; cancel removes a queued one but not a running one', async () => {
    const ops = createOperations({});
    const g = gate(); const order = [];
    const a = ops.run({ account: 'x', kind: 'login', fn: async () => { await g.p; order.push('a'); } });
    const b = ops.run({ account: 'x', kind: 'twofa.begin', wait: true, fn: async () => { order.push('b'); } });
    const c = ops.run({ account: 'x', kind: 'twofa.finish', wait: true, fn: async () => { order.push('c'); } });
    c.catch(() => {});
    const queued = ops.pending().filter((o) => o.status === 'queued');
    assert.strictEqual(queued.length, 2);
    assert.strictEqual(ops.cancel(queued.find((o) => o.kind === 'twofa.finish').id).ok, true);
    assert.strictEqual(ops.cancel(ops.pending().find((o) => o.status === 'running').id).ok, false);
    g.open();
    await a; await b;
    await assert.rejects(() => c, (e) => e.code === 'cancelled');
    assert.deepStrictEqual(order, ['a', 'b']);
});

test('the queue is bounded', async () => {
    const ops = createOperations({});
    const g = gate();
    const first = ops.run({ account: 'q', kind: 'forget', fn: async () => g.p });
    const waiting = [];
    for (let i = 0; i < 5; i++) { const p = ops.run({ account: 'q', kind: 'login', wait: true, fn: async () => 1 }); p.catch(() => {}); waiting.push(p); }
    await assert.rejects(() => ops.run({ account: 'q', kind: 'login', wait: true, fn: async () => 1 }), (e) => e.code === 'queue-full');
    g.open(); await first; await Promise.allSettled(waiting);
});

test('idempotency: the same key returns the first operation and runs fn once; a failed one may be tried again; an unknown one never runs again', async () => {
    const ops = createOperations({});
    let runs = 0; const g = gate();
    const a = ops.run({ account: 'k', kind: 'twofa.begin', key: 'button-1', fn: async () => { runs++; await g.p; return 'r'; } });
    const b = ops.run({ account: 'k', kind: 'twofa.begin', key: 'button-1', fn: async () => { runs++; return 'second'; } });
    g.open();
    assert.strictEqual(await a, 'r'); assert.strictEqual(await b, 'r'); assert.strictEqual(runs, 1);
    assert.strictEqual(await ops.run({ account: 'k', kind: 'twofa.begin', key: 'button-1', fn: async () => { runs++; } }), 'r', 'a finished one is returned for a short time');
    assert.strictEqual(runs, 1);
    let tries = 0;
    await assert.rejects(() => ops.run({ account: 'k2', kind: 'login', key: 'k', fn: async () => { tries++; throw new Error('nope'); } }));
    await assert.rejects(() => ops.run({ account: 'k2', kind: 'login', key: 'k', fn: async () => { tries++; throw new Error('nope'); } }));
    assert.strictEqual(tries, 2, 'a failure is not remembered as the answer');
    let side = 0;
    const slow = () => ops.run({ account: 'k3', kind: 'twofa.begin', key: 'same', sideEffects: true, timeoutMs: 20, fn: async () => { side++; await new Promise((r) => setTimeout(r, 80)); } });
    await assert.rejects(slow, (e) => e.unknownOutcome === true);
    await assert.rejects(slow, (e) => e.unknownOutcome === true, 'the unknown answer is returned, the operation is not started again');
    assert.strictEqual(side, 1);
});

test('limits: per account and kind, and one budget for network operations; the refusal says when to come back', async () => {
    let t = 1000;
    const ops = createOperations({ now: () => t, limits: { 'twofa.begin': { max: 2, windowMs: 60000 } }, budget: { max: 3, windowMs: 10000 } });
    await ops.run({ account: 'l', kind: 'twofa.begin', fn: async () => 1 });
    t += 1000;
    await ops.run({ account: 'l', kind: 'twofa.begin', fn: async () => 1 });
    t += 1000;
    await assert.rejects(() => ops.run({ account: 'l', kind: 'twofa.begin', fn: async () => 1 }), (e) => e.code === 'rate-limit' && e.retryAfterMs > 50000);
    await ops.run({ account: 'other', kind: 'twofa.begin', fn: async () => 1 });
    t += 60000;
    await ops.run({ account: 'l', kind: 'twofa.begin', fn: async () => 1 });
    t = 100000;
    for (let i = 0; i < 3; i++) await ops.run({ account: 'n' + i, kind: 'x', network: true, fn: async () => 1 });
    await assert.rejects(() => ops.run({ account: 'n9', kind: 'x', network: true, fn: async () => 1 }), (e) => e.code === 'budget' && e.retryAfterMs > 0);
    await ops.run({ account: 'n9', kind: 'x', network: false, fn: async () => 1 });
    t += 10001;
    await ops.run({ account: 'n9', kind: 'x', network: true, fn: async () => 1 });
});

test('retry: only when the operation says it is safe AND the error says it is retryable; waits grow; the number of tries is capped', async () => {
    const waits = [];
    const ops = createOperations({ sleep: (ms) => { waits.push(ms); return Promise.resolve(); } });
    let n = 0;
    const r = await ops.run({ account: 'r', kind: 'read', retry: { safe: true, max: 4, baseMs: 100 }, fn: async () => { n++; if (n < 3) throw Object.assign(new Error('busy'), { retryable: true }); return 'ok'; } });
    assert.strictEqual(r, 'ok'); assert.deepStrictEqual(waits, [100, 200]);
    let m = 0;
    await assert.rejects(() => ops.run({ account: 'r2', kind: 'read', retry: { safe: true, max: 3, baseMs: 1 }, fn: async () => { m++; throw Object.assign(new Error('always'), { retryable: true }); } }), /always/);
    assert.strictEqual(m, 3);
    let p = 0;
    await assert.rejects(() => ops.run({ account: 'r3', kind: 'read', retry: { safe: true, max: 3 }, fn: async () => { p++; throw new Error('not retryable'); } }));
    assert.strictEqual(p, 1);
    let q = 0;
    await assert.rejects(() => ops.run({ account: 'r4', kind: 'read', retry: { safe: false, max: 3 }, fn: async () => { q++; throw Object.assign(new Error('x'), { retryable: true }); } }));
    assert.strictEqual(q, 1, 'without safe: true there is no retry');
    let u = 0;
    await assert.rejects(() => ops.run({ account: 'r5', kind: 'twofa.begin', sideEffects: true, retry: { safe: true, max: 3 }, fn: async () => { u++; throw Object.assign(new Error('socket closed after sending'), { retryable: true, unknownOutcome: true }); } }), (e) => e.unknownOutcome === true);
    assert.strictEqual(u, 1, 'an unknown outcome with side effects is never repeated');
});

test('quarantine and lockdown are asked first and refuse before anything runs', async () => {
    let state = 'quarantine';
    const ops = createOperations({ isBlocked: (acc, kind) => (state === 'off' ? null : state) });
    let ran = false;
    await assert.rejects(() => ops.run({ account: 'z', kind: 'login', fn: async () => { ran = true; } }), (e) => e.code === 'quarantine' && e.status === 423);
    state = 'lockdown';
    await assert.rejects(() => ops.run({ account: 'z', kind: 'login', fn: async () => { ran = true; } }), (e) => e.code === 'lockdown');
    assert.strictEqual(ran, false);
    state = 'off';
    await ops.run({ account: 'z', kind: 'login', fn: async () => { ran = true; } });
    assert.strictEqual(ran, true);
});

test('history file: private, holds no secret, and an operation that was running when the program stopped comes back as "unknown" and is not repeated', async () => {
    const dir = path.join(root, 'hist');
    const a = createOperations({ dir });
    await a.run({ account: 'h', kind: 'twofa.begin', sideEffects: true, fn: async () => 'secret-result-SHOULD-NOT-BE-LOGGED' });
    const file = path.join(dir, 'account-ops.jsonl');
    assert.strictEqual(fs.statSync(file).mode & 0o077, 0);
    assert.ok(!fs.readFileSync(file, 'utf8').includes('SHOULD-NOT-BE-LOGGED'));
    // simulate a stop in the middle of a side-effect operation and of a harmless one
    fs.appendFileSync(file, JSON.stringify({ id: 'cut-1', account: 'h', kind: 'twofa.finish', status: 'running', createdAt: 1, startedAt: 2, endedAt: null, attempts: 1, reason: '', sideEffects: true }) + '\n');
    fs.appendFileSync(file, JSON.stringify({ id: 'cut-2', account: 'h', kind: 'read', status: 'running', createdAt: 1, startedAt: 2, endedAt: null, attempts: 1, reason: '', sideEffects: false }) + '\n');
    const b = createOperations({ dir });
    assert.deepStrictEqual(b.recovered.map((o) => o.id + ':' + o.status).sort(), ['cut-1:unknown', 'cut-2:cancelled']);
    assert.strictEqual(b.needsLook().length, 1);
    assert.match(b.needsLook()[0].reason, /check the account/);
    const again = createOperations({ dir });
    assert.deepStrictEqual(again.recovered, [], 'once recorded it is not recovered again');
    const read = readHistory(dir, 10, 'h');
    assert.ok(read.some((e) => e.id === 'cut-1' && e.status === 'unknown'));
});

test('2FA set-up goes through the engine: recorded without the secret, refused (423) before any Steam call when the account is blocked, and "checked" clears an unknown one', async () => {
    const { EventEmitter } = require('node:events');
    const { create } = require('../src/twofa-service');
    const totp = require('../r4r/steam-2fa/src/totp');
    const { acknowledge } = require('../src/account-ops');
    const SHARED = Buffer.from('0123456789abcdefghij').toString('base64');
    const calls = [];
    const pending = {};
    const factory = () => {
        const c = new EventEmitter();
        c.logOn = () => { calls.push('logOn'); setImmediate(() => c.emit('loggedOn')); };
        c.logOff = () => {};
        c.enableTwoFactor = async () => ({ status: 1, shared_secret: SHARED, identity_secret: 'aWQ=', revocation_code: 'R99999', phone_number_hint: '42' });
        return c;
    };
    const dir = path.join(root, 'twofa-ops');
    let block = null;
    const ops = createOperations({ dir, isBlocked: () => block });
    const svc = create({ options: {}, log: { info() {}, warn() {} }, dataDir: '/unused', ops, deps: {
        tokens: { listAccounts: () => ['vsampleaccount'], getToken: () => 'REFRESH-TOKEN-SECRET-xyz' },
        secrets: { listAccounts: () => [], hasAccountSecrets: () => false, getAccountSecrets: () => null, readPending: (n) => pending[n] || null, writePending: (n, d) => { pending[n] = d; }, saveAccountSecrets() {}, deletePending() {} },
        totp, createClient: factory, names: () => new Map(), now: () => 1000000
    } });
    const id = (await svc.handle({ method: 'GET', route: 'state' })).accounts[0].id;
    block = 'quarantine';
    await assert.rejects(() => svc.handle({ method: 'POST', route: 'begin', body: { id } }), (e) => e.status === 423);
    assert.strictEqual(calls.length, 0, 'no Steam call was made');
    block = null;
    const r = await svc.handle({ method: 'POST', route: 'begin', body: { id } });
    assert.strictEqual(r.ok, true);
    const rec = ops.recent(10);
    assert.ok(rec.some((h) => h.kind === 'twofa.begin' && h.status === 'done'));
    assert.ok(rec.some((h) => h.status === 'refused' && /quarantine/.test(h.reason)));
    const text = fs.readFileSync(ops.file, 'utf8');
    assert.ok(!text.includes('vsampleaccount') && !text.includes(SHARED) && !text.includes('R99999'));
    // an unknown one is cleared only by "checked"
    fs.appendFileSync(ops.file, JSON.stringify({ id: 'u-1', account: 'vs***t', kind: 'twofa.finish', status: 'unknown', createdAt: 1, endedAt: 2, attempts: 1, reason: 'no clear answer', sideEffects: true }) + '\n');
    assert.strictEqual(readHistory(dir).filter((e) => e.status === 'unknown').length, 1);
    assert.strictEqual(acknowledge(dir, 'nope').ok, false);
    assert.strictEqual(acknowledge(dir, 'u-1', 'Guard is active in the Steam app').ok, true);
    assert.strictEqual(readHistory(dir).filter((e) => e.status === 'unknown').length, 0);
    assert.strictEqual(acknowledge(dir, 'u-1').ok, false, 'already cleared');
});

test('panel routes /api/operations and cancel (admin only), CLI "ops" lists, shows unknown with exit 3, and "checked" clears it', async () => {
    const http = require('node:http');
    const { spawnSync } = require('node:child_process');
    const { createWebServer } = require('../src/web/server');
    const ops = createOperations({});
    const g = gate();
    ops.run({ account: 'pa', kind: 'login', fn: async () => g.p }).catch(() => {});
    const waiting = ops.run({ account: 'pa', kind: 'twofa.begin', wait: true, fn: async () => 1 }); waiting.catch(() => {});
    const TOKEN = 'a'.repeat(32);
    const events = [];
    const p = createWebServer({ controller: { snapshot: () => ({ accounts: [] }), logs: () => [], operations: () => ({ pending: ops.pending(), recent: ops.recent(5), needsLook: ops.needsLook() }), cancelOperation: (id) => ops.cancel(id) }, token: TOKEN, port: 0, log: { info() {}, warn() {} }, securityLog: (e) => events.push(e) });
    const addr = await p.listen();
    const call = (method, route, { body, headers = {} } = {}) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: addr.port, method, path: route, headers: Object.assign({ Host: '127.0.0.1:' + addr.port }, headers) }, (res) => { let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: t })); });
        req.on('error', reject); req.end(body === undefined ? undefined : JSON.stringify(body));
    });
    const json = { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:' + addr.port };
    try {
        assert.strictEqual((await call('GET', '/api/operations')).status, 401);
        const login = await call('POST', '/api/login', { body: { token: TOKEN }, headers: json });
        const h = Object.assign({ Cookie: login.headers['set-cookie'][0].split(';')[0] }, json);
        const list = JSON.parse((await call('GET', '/api/operations', { headers: h })).text);
        assert.strictEqual(list.pending.length, 2);
        const queued = list.pending.find((o) => o.status === 'queued');
        assert.strictEqual((await call('POST', '/api/operations/' + queued.id + '/cancel', { body: {}, headers: { Cookie: h.Cookie } })).status, 403, 'needs same-origin JSON');
        assert.strictEqual((await call('POST', '/api/operations/' + queued.id + '/cancel', { body: {}, headers: h })).status, 200);
        assert.strictEqual((await call('POST', '/api/operations/' + queued.id + '/cancel', { body: {}, headers: h })).status, 200, 'cancelling a queued operation twice is harmless');
        assert.strictEqual((await call('POST', '/api/operations/nope-nope/cancel', { body: {}, headers: h })).status, 409, 'an unknown id is refused');
        assert.ok(events.length >= 1);
    } finally { g.open(); await p.close(); }
    await assert.rejects(() => waiting, (e) => e.code === 'cancelled');

    const dir = path.join(root, 'cli-ops');
    fs.mkdirSync(dir, { recursive: true });
    const BIN = path.join(__dirname, '..', 'bin', 'vsa-idle.js');
    const run = (args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', timeout: 30000, env: Object.assign({}, process.env, { VSA_IDLE_DIR: dir, VSA_KEY_DIR: path.join(root, 'cli-ops-keys') }) });
    assert.match(run(['ops']).stdout, /No operation was recorded yet/);
    fs.writeFileSync(path.join(dir, 'account-ops.jsonl'), JSON.stringify({ id: 'x-1', account: 'al***e', kind: 'twofa.finish', status: 'unknown', createdAt: 1, endedAt: 2, reason: 'no clear answer', sideEffects: true }) + '\n');
    const u = run(['ops', 'unknown']);
    assert.strictEqual(u.status, 3);
    assert.match(u.stdout, /never repeated by itself/);
    assert.strictEqual(run(['ops', 'checked', 'x-1', 'Guard', 'is', 'on']).status, 0);
    assert.match(run(['ops', 'unknown']).stdout, /No operation with an unknown outcome/);
    assert.match(run(['doctor', '--offline']).stdout, /Audit log/);
});
