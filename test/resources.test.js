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
const { createBreaker, createBreakerSet } = require('../src/circuit-breaker');
const { createGovernor, PROFILES, FILE } = require('../src/resource-governor');
const { createStartQueue } = require('../src/start-queue');
const { createBroker } = require('../src/network-broker');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-res-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

test('circuit breaker: opens after repeated failures, lets ONE probe through after the pause, doubles the pause on a failed probe, closes on success', () => {
    let t = 1000;
    const b = createBreaker({ failureThreshold: 3, windowMs: 10000, cooldownMs: 1000, maxCooldownMs: 3000 }, () => t);
    b.failure(); b.failure();
    assert.strictEqual(b.allow().ok, true);
    b.failure();
    const closed = b.allow();
    assert.strictEqual(closed.ok, false);
    assert.strictEqual(closed.state, 'open');
    t += 1000;
    const probe = b.allow();
    assert.strictEqual(probe.ok, true);
    assert.strictEqual(probe.probe, true);
    assert.strictEqual(b.allow().ok, false, 'only one probe at a time');
    b.failure();
    assert.strictEqual(b.snapshot().cooldownMs, 2000);
    t += 1999;
    assert.strictEqual(b.allow().ok, false, 'the longer pause is kept');
    t += 1;
    assert.strictEqual(b.allow().ok, true);
    b.failure();
    assert.strictEqual(b.snapshot().cooldownMs, 3000, 'capped');
    t += 3000;
    b.allow(); b.success();
    assert.strictEqual(b.snapshot().state, 'closed');
    assert.strictEqual(b.snapshot().cooldownMs, 1000);
    // old failures fall out of the window
    b.failure(); b.failure(); t += 20000; b.failure();
    assert.strictEqual(b.allow().ok, true);
});

test('circuit breaker set: bounded number of keys, keys are independent', () => {
    const set = createBreakerSet({ failureThreshold: 1 }, Date.now, 3);
    set.get('a').failure();
    assert.strictEqual(set.get('a').allow().ok, false);
    assert.strictEqual(set.get('b').allow().ok, true);
    for (const k of ['c', 'd', 'e']) set.get(k);
    assert.ok(Object.keys(set.snapshot()).length <= 3);
});

function mem(used, over = {}) {
    return Object.assign({ disk: { totalBytes: 100e9, freeBytes: 50e9, freePercent: 50 }, memory: { usedPercent: used }, load: [0.1, 0.1, 0.1], cpus: 4 }, over);
}

test('resource governor: pauses NEW work above the profile limit, resumes only below the lower limit (no flapping), never on a read error', () => {
    let cur = mem(50);
    let t = 1;
    const warns = [];
    const g = createGovernor({ dir: null, read: () => cur, now: () => t, log: { warn: (m) => warns.push(m), info() {} } });
    assert.strictEqual(g.profile(), 'balanced');
    assert.strictEqual(g.allow('start').ok, true);
    cur = mem(90); t += 20000;
    const no = g.allow('start');
    assert.strictEqual(no.ok, false);
    assert.match(no.reason, /memory is 90%/);
    assert.strictEqual(warns.length, 1);
    cur = mem(85); t += 20000; // below the pause limit (88) but above the resume limit (80)
    assert.strictEqual(g.allow('start').ok, false, 'still held');
    cur = mem(79); t += 20000;
    assert.strictEqual(g.allow('start').ok, true);
    assert.strictEqual(g.status().pauseCount, 1);
    cur = null; t += 20000; // unreadable
    assert.strictEqual(g.allow('start').ok, true, 'a read error never holds work');
    cur = mem(10, { load: [12, 5, 3] }); t += 20000;
    assert.match(g.allow('module').reason, /load is 3\.00 per core/);
    cur = mem(10, { disk: { totalBytes: 100e9, freeBytes: 1e9, freePercent: 1 } }); t += 20000; // still held: load known? sample again
    g.sample();
    assert.strictEqual(g.status().paused, true);
});

test('resource governor: profiles differ in the stated direction; the choice is saved privately; a damaged or unknown file means balanced', () => {
    assert.ok(PROFILES.conservative.memPause < PROFILES.balanced.memPause && PROFILES.balanced.memPause < PROFILES.performance.memPause);
    assert.ok(PROFILES.conservative.startGapMs > PROFILES.balanced.startGapMs && PROFILES.balanced.startGapMs > PROFILES.performance.startGapMs);
    assert.ok(PROFILES.conservative.brokerPerMinute < PROFILES.performance.brokerPerMinute);
    for (const p of Object.values(PROFILES)) assert.ok(p.memResume < p.memPause && p.loadResume < p.loadPause);
    const dir = path.join(tmp, 'gov');
    fs.mkdirSync(dir);
    const g = createGovernor({ dir, read: () => mem(10) });
    assert.throws(() => g.setProfile('turbo'), /Unknown profile/);
    g.setProfile('conservative');
    assert.strictEqual(createGovernor({ dir, read: () => mem(10) }).profile(), 'conservative');
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(dir, FILE)).mode & 0o077, 0);
    fs.writeFileSync(path.join(dir, FILE), '{broken');
    const damaged = createGovernor({ dir, read: () => mem(10) });
    assert.strictEqual(damaged.profile(), 'balanced');
    assert.match(damaged.status().profileNote, /damaged/);
    fs.writeFileSync(path.join(dir, FILE), JSON.stringify({ profile: 'x' }));
    assert.strictEqual(createGovernor({ dir, read: () => mem(10) }).profile(), 'balanced');
    // a new profile is judged with its own limits at once
    const g2 = createGovernor({ read: () => mem(85) });
    assert.strictEqual(g2.allow('start').ok, true);
    g2.setProfile('conservative');
    assert.strictEqual(g2.allow('start').ok, false);
});

test('start queue gate: the next account is held while the gate says no, nothing already running is touched, and it starts when the gate opens', () => {
    const timers = []; let id = 0;
    const fake = { setTimeout: (fn, ms) => { timers.push({ id: ++id, fn, ms }); return id; }, clearTimeout: (x) => { const i = timers.findIndex((q) => q.id === x); if (i >= 0) timers.splice(i, 1); } };
    let open = false; const logs = [];
    const q = createStartQueue({ log: { info: (m) => logs.push(m), warn: (m) => logs.push(m) }, timers: fake, gate: () => (open ? { ok: true } : { ok: false, reason: 'memory is 95% used', retryInMs: 5000 }) });
    const started = [];
    q.add({ account: 'a', who: 'a', start: () => started.push('a'), stopped: false });
    assert.deepStrictEqual(started, []);
    assert.strictEqual(q.held(), true);
    q.add({ account: 'b', who: 'b', start: () => started.push('b'), stopped: false });
    assert.strictEqual(logs.filter((m) => /waits/.test(m)).length, 1, 'said once');
    open = true;
    const retry = timers.shift(); retry.fn();
    assert.deepStrictEqual(started, ['a']);
    assert.strictEqual(q.held(), false);
});

function rig(over = {}) {
    let clock = 1700000000000;
    const calls = [];
    const OK = '{"10":{"success":false}}';
    const broker = createBroker({
        lookup: async () => [{ address: '8.8.8.8', family: 4 }],
        transport: over.transport || (async (req) => { calls.push(req); return { status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from(OK) }; }),
        now: () => clock, sleep: async (ms) => { clock += ms; }, gate: over.gate, perMinute: over.perMinute, breakerOptions: over.breakerOptions
    });
    return { broker, calls, advance: (ms) => { clock += ms; } };
}
const ask = (r, n = 10) => r.broker.request({ moduleId: 'm', endpoint: 'store.details', params: { appids: n, cc: 'us', l: 'english' }, allowed: ['store.details'] });

test('broker cache: a repeated public request inside its time is answered locally (no network, no budget), and a different request is not', async () => {
    const r = rig({ perMinute: () => 1 });
    const a = await ask(r);
    assert.strictEqual(a.cached, undefined);
    const b = await ask(r);
    assert.strictEqual(b.cached, true);
    assert.strictEqual(b.body, a.body);
    assert.strictEqual(r.calls.length, 1);
    await assert.rejects(() => ask(r, 11), (e) => e.code === 'BUDGET' && e.status === 429, 'the one request of this minute was used');
    r.advance(61000);
    await ask(r, 11);
    assert.strictEqual(r.calls.length, 2);
});

test('broker budget: refused over the profile limit, never "caught up" faster; a held gate refuses new requests with 503', async () => {
    const r = rig({ perMinute: () => 2 });
    await ask(r, 1); await ask(r, 2);
    await assert.rejects(() => ask(r, 3), (e) => e.code === 'BUDGET' && e.retryAt > 0);
    assert.strictEqual(r.calls.length, 2);
    let held = true;
    const g = rig({ gate: () => (held ? { ok: false, reason: 'memory is 95% used' } : { ok: true }) });
    await assert.rejects(() => ask(g), (e) => e.code === 'HELD' && e.status === 503);
    assert.strictEqual(g.calls.length, 0);
    held = false;
    await ask(g);
    assert.strictEqual(g.calls.length, 1);
});

test('broker circuit: repeated network failures stop calls to that host for a while, one probe follows, a 429 or a refused request does not count as an outage', async () => {
    let fail = true;
    const r = rig({ breakerOptions: { failureThreshold: 3, cooldownMs: 60000 }, transport: async (req) => { r.calls.push(req); if (fail) throw Object.assign(new Error('x'), { status: 502, code: 'NETWORK' }); return { status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from('{"10":{"success":false}}') }; } });
    for (let i = 1; i <= 3; i++) await assert.rejects(() => ask(r, i), (e) => e.code === 'NETWORK');
    const before = r.calls.length;
    await assert.rejects(() => ask(r, 4), (e) => e.code === 'CIRCUIT_OPEN' && e.status === 503);
    assert.strictEqual(r.calls.length, before, 'no call while open');
    r.advance(61000);
    fail = false;
    await ask(r, 5);
    assert.strictEqual(r.broker.breakers()['store.steampowered.com'].state, 'closed');
    // 5xx counts, 4xx does not
    const s = rig({ breakerOptions: { failureThreshold: 2, cooldownMs: 60000 }, transport: async (req) => ({ status: 404, headers: {}, body: Buffer.alloc(0) }) });
    for (let i = 1; i <= 4; i++) await assert.rejects(() => ask(s, i), (e) => e.code === 'HTTP_404');
    const e5 = rig({ breakerOptions: { failureThreshold: 2, cooldownMs: 60000 }, transport: async (req) => ({ status: 503, headers: {}, body: Buffer.alloc(0) }) });
    await assert.rejects(() => ask(e5, 1), (e) => e.code === 'HTTP_503');
    await assert.rejects(() => ask(e5, 2), (e) => e.code === 'HTTP_503');
    await assert.rejects(() => ask(e5, 3), (e) => e.code === 'CIRCUIT_OPEN');
});

test('CLI "resources" shows the profile and what is held, changes the profile (saved privately, audited), and refuses an unknown one; doctor has a Resources row', () => {
    const { spawnSync } = require('node:child_process');
    const dir = path.join(tmp, 'cli');
    fs.mkdirSync(dir, { recursive: true });
    const BIN = path.join(__dirname, '..', 'bin', 'vsa-idle.js');
    const run = (args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', timeout: 30000, env: Object.assign({}, process.env, { VSA_IDLE_DIR: dir, VSA_KEY_DIR: path.join(tmp, 'cli-keys') }) });
    const a = run(['resources']);
    assert.strictEqual(a.status, 0, a.stderr);
    assert.match(a.stdout, /Resource profile: balanced/);
    assert.match(a.stdout, /do not cap the memory or CPU of a module process/);
    const j = JSON.parse(run(['resources', '--json']).stdout);
    assert.strictEqual(j.profile, 'balanced');
    assert.ok(j.limits.brokerPerMinute > 0);
    assert.strictEqual(run(['resources', 'profile', 'turbo']).status, 2);
    assert.strictEqual(run(['resources', 'profile']).status, 2);
    assert.strictEqual(run(['resources', 'profile', 'conservative']).status, 0);
    assert.match(run(['resources']).stdout, /Resource profile: conservative/);
    assert.match(run(['doctor', '--offline']).stdout, /Resources/);
    assert.match(fs.readFileSync(path.join(dir, 'audit-log.jsonl'), 'utf8'), /resources\.profile/);
});

test('panel routes /api/resources (GET) and /api/resources/profile (POST, same-origin JSON), unknown profile is a 400', async () => {
    const http = require('node:http');
    const { createWebServer } = require('../src/web/server');
    const gov = createGovernor({ read: () => mem(10) });
    const events = [];
    const TOKEN = 'b'.repeat(32);
    const p = createWebServer({ controller: { snapshot: () => ({ accounts: [] }), logs: () => [], resources: () => gov.status(), setResourceProfile: (n) => gov.setProfile(n) }, token: TOKEN, port: 0, log: { info() {}, warn() {} }, securityLog: (e) => events.push(e) });
    const addr = await p.listen();
    const call = (method, route, { body, headers = {} } = {}) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: addr.port, method, path: route, headers: Object.assign({ Host: '127.0.0.1:' + addr.port }, headers) }, (res) => { let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: t })); });
        req.on('error', reject); req.end(body === undefined ? undefined : JSON.stringify(body));
    });
    const json = { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:' + addr.port };
    try {
        assert.strictEqual((await call('GET', '/api/resources')).status, 401);
        const login = await call('POST', '/api/login', { body: { token: TOKEN }, headers: json });
        const h = Object.assign({ Cookie: login.headers['set-cookie'][0].split(';')[0] }, json);
        const got = JSON.parse((await call('GET', '/api/resources', { headers: h })).text);
        assert.strictEqual(got.profile, 'balanced');
        assert.strictEqual((await call('POST', '/api/resources/profile', { body: { profile: 'performance' }, headers: { Cookie: h.Cookie } })).status, 403);
        assert.strictEqual((await call('POST', '/api/resources/profile', { body: { profile: 'turbo' }, headers: h })).status, 400);
        const ok = await call('POST', '/api/resources/profile', { body: { profile: 'performance' }, headers: h });
        assert.strictEqual(ok.status, 200);
        assert.strictEqual(JSON.parse(ok.text).profile, 'performance');
        assert.ok(events.includes('resources.profile'));
    } finally { await p.close(); }
});
