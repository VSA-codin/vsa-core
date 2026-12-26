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
const { spawnSync } = require('node:child_process');
const { assess } = require('../src/recovery-plan');
const { createCleanRoom, onlyShipped } = require('../src/clean-room');
const { createApiTokens } = require('../src/api-tokens');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-dr-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const NOW = Date.UTC(2026, 11, 1);
const GOOD = { now: NOW, backup: { enabled: true, count: 3, lastAt: NOW - 3600000, everyDays: 1, sameDisk: false }, recovery: 'current', keysApart: true, integrity: 'ok', journalInterrupted: 0, baselineApproved: true, cleanRoom: false };
const item = (r, id) => r.items.find((i) => i.id === id);
const sc = (r, id) => r.scenarios.find((s) => s.id === id);

test('recovery plan: with nothing in place the backup and the recovery copy are MISSING and the scenarios that need them are not ready', () => {
    const r = assess({ now: NOW, backup: { count: 0 }, recovery: 'none' });
    assert.strictEqual(item(r, 'backup').status, 'missing');
    assert.strictEqual(item(r, 'recovery').status, 'missing');
    assert.strictEqual(r.worst, 'fail');
    assert.strictEqual(sc(r, 'lost-machine').ready, false);
    assert.deepStrictEqual(sc(r, 'lost-machine').missing, ['A backup exists', 'A recovery copy of the keys exists']);
    assert.strictEqual(sc(r, 'key-lost').ready, false);
    assert.strictEqual(assess().items.length > 0, true, 'no facts at all does not throw');
});

test('recovery plan: everything in place is ready; the anchor is never called fine because the program cannot see where it is kept', () => {
    const r = assess(GOOD);
    assert.ok(r.scenarios.every((s) => s.ready), JSON.stringify(r.scenarios.filter((s) => !s.ready)));
    assert.strictEqual(item(r, 'anchor').status, 'unknown');
    assert.strictEqual(r.worst, 'ok');
    for (const s of r.scenarios) assert.ok(s.steps.length >= 2, s.id);
    assert.ok(sc(r, 'key-lost').steps.join(' ').includes('There is no hidden master key'));
});

test('recovery plan: an old backup, a backup on the same disk, a stale recovery copy, a differing program and an open journal are warnings, not "ok"', () => {
    assert.strictEqual(item(assess(Object.assign({}, GOOD, { backup: { enabled: true, count: 1, lastAt: NOW - 20 * 86400000, everyDays: 1, sameDisk: false } })), 'backup').status, 'warn');
    assert.strictEqual(item(assess(Object.assign({}, GOOD, { backup: Object.assign({}, GOOD.backup, { sameDisk: true }) })), 'backup-offsite').status, 'warn');
    assert.strictEqual(item(assess(Object.assign({}, GOOD, { recovery: 'stale' })), 'recovery').status, 'warn');
    const bad = assess(Object.assign({}, GOOD, { integrity: 'differs', journalInterrupted: 2, cleanRoom: true, baselineApproved: false }));
    assert.strictEqual(item(bad, 'program').status, 'warn');
    assert.strictEqual(sc(bad, 'panel').ready, false, 'a taken-over panel needs a verified program');
    assert.strictEqual(item(bad, 'journal').status, 'warn');
    assert.strictEqual(item(bad, 'clean-room').status, 'warn');
    assert.strictEqual(bad.worst, 'warn');
});

test('clean room state: a private flag file, a damaged file counts as ON, release removes it; only shipped modules pass the filter', () => {
    const d = fs.mkdtempSync(path.join(root, 'cr-'));
    const cr = createCleanRoom({ dir: d });
    assert.strictEqual(cr.active(), false);
    cr.start({ reason: 'x'.repeat(500), steps: { apiTokensRevoked: 2 } });
    assert.strictEqual(cr.active(), true);
    assert.ok(cr.read().reason.length <= 200);
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(cr.file).mode & 0o077, 0);
    fs.writeFileSync(cr.file, '{broken');
    assert.strictEqual(cr.active(), true);
    assert.strictEqual(cr.read().damaged, true);
    assert.strictEqual(cr.release(), true);
    assert.strictEqual(cr.active(), false);
    const same = (a, b) => path.resolve(a) === path.resolve(b);
    const r = onlyShipped([{ path: '/app/modules/twofa' }, { path: '/home/u/evil-module' }, null, { path: 5 }], ['/app/modules/twofa'], same);
    assert.deepStrictEqual(r.keep, [{ path: '/app/modules/twofa' }]);
    assert.deepStrictEqual(r.skipped, ['evil-module', '?', '?']);
});

test('API tokens: revokeAll removes every token and nothing verifies afterwards', () => {
    const d = fs.mkdtempSync(path.join(root, 'tok-'));
    const t = createApiTokens({ dir: d });
    const a = t.create({ label: 'a' });
    t.create({ label: 'b' });
    assert.ok(t.verify(a.token));
    assert.strictEqual(t.revokeAll(), 2);
    assert.strictEqual(t.verify(a.token), null);
    assert.strictEqual(t.list().length, 0);
    assert.strictEqual(t.revokeAll(), 0);
});

// A verified copy of the program in a temporary folder, so that the integrity check inside the command passes whatever state the work tree is in.
function verifiedCopy() {
    const src = path.join(__dirname, '..');
    const dst = fs.mkdtempSync(path.join(root, 'app-'));
    for (const name of ['bin', 'src', 'modules', 'twofa', 'deploy', 'scripts']) { try { fs.cpSync(path.join(src, name), path.join(dst, name), { recursive: true }); } catch (e) { /* a folder may not exist */ } }
    for (const f of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(src, f), path.join(dst, f));
    for (const link of ['node_modules', 'r4r', 'steam-2fa', 'extras']) { if (fs.existsSync(path.join(src, link))) fs.symlinkSync(path.join(src, link), path.join(dst, link)); }
    const m = spawnSync(process.execPath, [path.join(dst, 'scripts', 'make-manifest.js')], { cwd: dst, encoding: 'utf8' });
    assert.strictEqual(m.status, 0, m.stderr);
    return dst;
}

test('CLI: recovery-plan prints items and scenarios (exit 3 when something is MISSING); clean-room refuses a differing program, asks for confirmation, then revokes tokens, replaces the panel token, drops logins on request, writes an incident, and release ends it', { skip: process.platform === 'win32' }, () => {
    const app = verifiedCopy();
    const d = fs.mkdtempSync(path.join(root, 'data-'));
    const env = Object.assign({}, process.env, { VSA_IDLE_DIR: d, VSA_KEY_DIR: path.join(root, 'keys-' + path.basename(d)) });
    const run = (args, input) => spawnSync(process.execPath, [path.join(app, 'bin', 'vsa-idle.js'), ...args], { encoding: 'utf8', timeout: 60000, env, input });
    const plan = run(['recovery-plan']);
    assert.strictEqual(plan.status, 3, plan.stderr);
    assert.match(plan.stdout, /\[MISS\] A backup exists/);
    assert.match(plan.stdout, /NOT READY\] The VPS or the whole machine is lost/);
    assert.match(plan.stdout, /no hidden master key/);
    assert.ok(Array.isArray(JSON.parse(run(['recovery-plan', '--json']).stdout).scenarios));

    assert.match(run(['clean-room']).stdout, /not on/);
    // prepare: an API token, a saved login
    const tok = createApiTokens({ dir: d });
    const made = tok.create({ label: 'old' });
    const { createStore } = require('../src/store');
    const { createVault } = require('../src/vault');
    const store = createStore(d, { vault: createVault({ env: Object.assign({}, process.env, { VSA_KEY_DIR: env.VSA_KEY_DIR }) }) });
    store.setToken('alice', 'refresh-token-value');
    assert.deepStrictEqual(store.listAccounts(), ['alice']);

    const cancelled = run(['clean-room', 'start'], 'nope\n');
    assert.match(cancelled.stdout, /Cancelled/);
    assert.strictEqual(createApiTokens({ dir: d }).verify(made.token) !== null, true, 'nothing changed after a cancel');

    const start = run(['clean-room', 'start', '--yes', '--drop-logins']);
    assert.strictEqual(start.status, 0, start.stdout + start.stderr);
    assert.match(start.stdout, /apiTokensRevoked: 1/);
    assert.match(start.stdout, /steamLoginsRemoved: 1/);
    assert.deepStrictEqual(store.listAccounts(), [], 'the saved login is gone');
    assert.match(start.stdout, /New panel access token \(shown once\)/);
    assert.strictEqual(createApiTokens({ dir: d }).verify(made.token), null);
    assert.ok(fs.readdirSync(path.join(d, 'incidents')).some((n) => /^clean-room-/.test(n)));
    assert.ok(!fs.readFileSync(path.join(d, 'incidents', fs.readdirSync(path.join(d, 'incidents')).find((n) => /^clean-room-/.test(n))), 'utf8').includes('refresh-token-value'));
    assert.match(run(['clean-room', 'status']).stdout, /CLEAN ROOM IS ON/);
    assert.match(run(['doctor', '--offline']).stdout, /Clean room/);
    assert.match(fs.readFileSync(path.join(d, 'audit-log.jsonl'), 'utf8'), /cleanroom\.start/);
    assert.match(run(['clean-room', 'release']).stdout, /Clean room ended/);
    assert.match(run(['clean-room']).stdout, /not on/);

    // a differing program is refused
    fs.appendFileSync(path.join(app, 'src', 'flow.js'), '\n// changed\n');
    const refused = run(['clean-room', 'start', '--yes']);
    assert.strictEqual(refused.status, 1);
    assert.match(refused.stderr + refused.stdout, /must start from a verified copy/);
    assert.strictEqual(createCleanRoom({ dir: d }).active(), false);
});
