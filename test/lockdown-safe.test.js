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
const { createLockdown, applyLockdown, STATUS } = require('../src/lockdown');
const { createApiTokens } = require('../src/api-tokens');
const { createJit } = require('../src/jit');
const { createWebServer } = require('../src/web/server');
const safe = require('../src/safe-mode');
const { tmpDir } = require('./helpers-modules');

const root = tmpDir('vsa-lock-');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const BIN = path.join(__dirname, '..', 'bin', 'vsa-idle.js');
const run = (dir, args, extra = {}) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', timeout: 30000, env: Object.assign({}, process.env, { VSA_IDLE_DIR: dir }, extra) });

test('lockdown flag: private file, idempotent, release only removes it, a damaged file still means ON', () => {
    const dir = path.join(root, 'flag');
    const lk = createLockdown({ dir, now: () => 5000 });
    assert.strictEqual(lk.active(), null);
    const s = lk.engage({ reason: 'lost laptop\nmaybe', by: 'cli' });
    assert.strictEqual(s.since, 5000);
    assert.ok(!/\n/.test(s.reason));
    assert.strictEqual(fs.statSync(lk.file).mode & 0o077, 0);
    assert.strictEqual(lk.engage({ reason: 'again' }).since, 5000, 'a second call keeps the first');
    fs.writeFileSync(lk.file, '{ broken');
    const fresh = createLockdown({ dir });
    assert.ok(fresh.active(), 'unreadable file = on');
    assert.strictEqual(fresh.release(), true);
    assert.strictEqual(createLockdown({ dir }).active(), null);
});

test('applyLockdown: every step is reported on its own; a step that throws does not stop the others; unproven = unconfirmed', async () => {
    const dir = path.join(root, 'apply');
    const tokens = createApiTokens({ dir });
    tokens.create({ label: 'a' }); tokens.create({ label: 'b' });
    const jit = createJit();
    jit.issue({ module: 'twofa', op: 'twofa.begin', account: 'x' });
    let signed = 0;
    const modules = [
        { id: 'good', revoke: async () => ({ noActiveAccess: true }) },
        { id: 'stubborn', revoke: async () => ({ noActiveAccess: false }) },
        { id: 'broken', revoke: async () => { throw new Error('boom'); } }
    ];
    const r = await applyLockdown({ modules, jit, apiTokens: tokens, signOutAll: () => { signed = 3; return 3; } });
    const by = Object.fromEntries(r.steps.map((s) => [s.step, s]));
    assert.strictEqual(by.modules.status, STATUS.UNCONFIRMED);
    assert.match(by.modules.detail, /stubborn/);
    assert.match(by.modules.detail, /broken/);
    assert.strictEqual(by['one-time consents'].status, STATUS.CONFIRMED);
    assert.strictEqual(jit.active(), 0);
    assert.strictEqual(by['api tokens'].status, STATUS.CONFIRMED);
    assert.deepStrictEqual(tokens.list(), []);
    assert.strictEqual(signed, 3);
    assert.strictEqual(r.allConfirmed, false);
    const ok = await applyLockdown({ modules: [modules[0]], jit, apiTokens: tokens, signOutAll: () => 0 });
    assert.strictEqual(ok.allConfirmed, true);
    assert.ok(!/vsa_|hash|password/i.test(JSON.stringify(r)), 'the report holds no secret');
});

test('panel: while locked every API route answers 423, sessions end, the page assets stay; only the owner can start it; no way to end it from the panel', async () => {
    const dir = path.join(root, 'srv');
    const lockdown = createLockdown({ dir });
    let applied = 0;
    const TOKEN = 'a'.repeat(32);
    const p = createWebServer({ controller: { snapshot: () => ({ accounts: [] }), logs: () => [] }, token: TOKEN, port: 0, lockdown, onLockdown: () => { applied++; }, log: { info() {}, warn() {} } });
    const addr = await p.listen();
    const call = (method, route, { body, headers = {} } = {}) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: addr.port, method, path: route, headers: Object.assign({ Host: '127.0.0.1:' + addr.port }, headers) }, (res) => {
            let text = ''; res.on('data', (d) => { text += d; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
        });
        req.on('error', reject);
        req.end(body === undefined ? undefined : JSON.stringify(body));
    });
    const json = { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:' + addr.port };
    try {
        const login = await call('POST', '/api/login', { body: { token: TOKEN }, headers: json });
        assert.strictEqual(login.status, 200);
        const cookie = login.headers['set-cookie'][0].split(';')[0];
        assert.strictEqual((await call('GET', '/api/state', { headers: { Cookie: cookie } })).status, 200);
        assert.strictEqual(JSON.parse((await call('GET', '/api/lockdown')).text).active, false);
        assert.strictEqual((await call('POST', '/api/lockdown', { body: {}, headers: { Cookie: cookie } })).status, 403, 'needs the same-origin JSON headers');
        const started = await call('POST', '/api/lockdown', { body: {}, headers: Object.assign({ Cookie: cookie }, json) });
        assert.strictEqual(started.status, 200);
        assert.strictEqual(applied, 1);
        assert.ok(lockdown.active());
        for (const route of ['/api/state', '/api/me', '/api/tokens', '/api/v1/status']) {
            const r = await call('GET', route, { headers: { Cookie: cookie } });
            assert.strictEqual(r.status, 423, route);
        }
        assert.strictEqual((await call('POST', '/api/login', { body: { token: TOKEN }, headers: json })).status, 423, 'signing in is refused too');
        assert.strictEqual(JSON.parse((await call('GET', '/api/lockdown')).text).active, true);
        assert.strictEqual((await call('GET', '/')).status, 200, 'the public page still loads, so the panel can explain');
        assert.notStrictEqual((await call('DELETE', '/api/lockdown', { headers: { Cookie: cookie } })).status, 200);
        assert.ok(lockdown.active(), 'nothing in the panel ends it');
        lockdown.release();
        await new Promise((r) => setTimeout(r, 1100));
        assert.strictEqual((await call('GET', '/api/state', { headers: { Cookie: cookie } })).status, 401, 'the old session did not come back');
    } finally { await p.close(); }
});

test('CLI lockdown: flag, tokens revoked, nothing deleted (the data file stays), status and release', () => {
    const dir = path.join(root, 'cli');
    fs.mkdirSync(dir, { recursive: true });
    const tokens = createApiTokens({ dir });
    tokens.create({ label: 'x' });
    fs.writeFileSync(path.join(dir, 'keep.txt'), 'data');
    const r = run(dir, ['lockdown', '--reason', 'test']);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /Emergency Lockdown is ON/);
    assert.match(r.stdout, /api tokens.*1 revoked/);
    assert.deepStrictEqual(tokens.list(), []);
    assert.ok(fs.existsSync(path.join(dir, 'keep.txt')));
    assert.ok(fs.readdirSync(path.join(dir, 'incidents')).length === 1);
    assert.ok(!/vsa_[A-Za-z0-9_-]{43}/.test(fs.readFileSync(path.join(dir, 'incidents', fs.readdirSync(path.join(dir, 'incidents'))[0]), 'utf8')));
    assert.match(run(dir, ['lockdown', 'status']).stdout, /is ON since/);
    assert.match(run(dir, ['lockdown', 'release']).stdout, /Lockdown ended/);
    assert.match(run(dir, ['lockdown', 'status']).stdout, /is off/);
    assert.strictEqual(run(dir, ['lockdown', 'bogus']).status, 2);
});

test('Safe Mode: finds a damaged config and restores the previous one; never creates a key; reports a missing key instead of making one', () => {
    const dir = path.join(root, 'safe');
    const keys = path.join(root, 'safe-keys');
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(keys, { recursive: true, mode: 0o700 });
    const env = { VSA_KEY_DIR: keys };
    fs.writeFileSync(path.join(dir, 'config.json'), '{ broken');
    fs.writeFileSync(path.join(dir, 'config.json.last-good'), JSON.stringify({ web: { enabled: true } }));
    const before = fs.readdirSync(keys).length;
    const r = run(dir, ['safe-mode'], env);
    assert.strictEqual(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stdout, /\[PROBLEM\] config/);
    assert.match(r.stdout, /--restore-config/);
    assert.match(r.stdout, /Do NOT start the service/);
    assert.strictEqual(fs.readdirSync(keys).length, before, 'no key was created');
    const fixed = run(dir, ['safe-mode', '--restore-config'], env);
    assert.match(fixed.stdout, /config restored/);
    assert.match(fixed.stdout, /\[ok\]\s+config/);
    assert.ok(fs.readdirSync(dir).some((n) => n.startsWith('config.json.broken-')), 'the broken file is kept');
    assert.strictEqual(fs.readdirSync(keys).length, before, 'still no key');
    assert.ok(!/connect|fetch/i.test(fs.readFileSync(path.join(__dirname, '..', 'src', 'safe-mode.js'), 'utf8').replace(/\/\/.*$/gm, '')), 'the module has no network code');
});

test('safe-mode helpers: restore needs a previous file; backups are listed, not opened', () => {
    const dir = path.join(root, 'sh');
    fs.mkdirSync(path.join(dir, 'backups', '2026-01-01'), { recursive: true });
    assert.throws(() => safe.restoreConfig(path.join(dir, 'config.json')), /no previous config/i);
    fs.writeFileSync(path.join(dir, 'backups', '2026-01-01', 'vsa-backup-20260101-0300.vsabak'), 'x');
    const b = safe.checkBackups(path.join(dir, 'backups'));
    assert.strictEqual(b.ok, true);
    assert.strictEqual(b.files.length, 1);
    assert.strictEqual(safe.checkBackups(path.join(dir, 'nope')).ok, false);
});

test('run --safe refuses to start (and makes no key) when sealed data exists but its key is missing', () => {
    const dir = path.join(root, 'nokey');
    const keys = path.join(root, 'nokey-keys');
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(keys, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, 'tokens.json'), 'vsa-enc1.AAAA');
    assert.strictEqual(safe.sealedDataPresent(dir), true);
    assert.strictEqual(safe.sealedDataPresent(path.join(root, 'sh')), false);
    const r = run(dir, ['run', '--safe'], { VSA_KEY_DIR: keys });
    assert.strictEqual(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /no key was created/);
    assert.deepStrictEqual(fs.readdirSync(keys), []);
});
