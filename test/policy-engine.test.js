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
const pe = require('../src/policy-engine');
const cp = require('../src/config-preview');
const { validate } = require('../src/config');

const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'vsa-idle.js');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-pol-'));
const ev = (raw, policy = pe.defaults(), extra = {}) => pe.evaluate(policy, { config: validate(raw), sandboxLevel: null, root: ROOT, ...extra });
const row = (r, id) => r.rows.find((x) => x.id === id);

test('safe defaults validate; built-in rules cannot get a mode; unknown rules, bad modes and missing reasons are rejected', () => {
    assert.deepStrictEqual(pe.validate(pe.defaults()), []);
    const d = () => pe.defaults();
    let p = d(); p.rules['secrets-never-to-modules'] = { mode: 'off', reason: 'x'.repeat(30) }; assert.ok(pe.validate(p).some((x) => /built-in/.test(x)));
    p = d(); p.rules.nope = { mode: 'warn' }; assert.ok(pe.validate(p).some((x) => /unknown rule/.test(x)));
    p = d(); p.rules['panel-local-only'] = { mode: 'maybe' }; assert.ok(pe.validate(p).some((x) => /mode must be/.test(x)));
    p = d(); p.rules['panel-local-only'] = { mode: 'off', reason: 'too short' }; assert.ok(pe.validate(p).some((x) => /20 characters/.test(x)));
    p = d(); delete p.rules['panel-local-only']; assert.ok(pe.validate(p).some((x) => /missing/.test(x)));
    assert.ok(pe.validate(null).length && pe.validate({ v: 2, rules: {} }).length && pe.validate({ v: 1 }).length);
});

test('conflicts: both layers of module protection cannot be off at once', () => {
    const p = pe.defaults();
    p.rules['outside-modules-sandboxed'] = { mode: 'off', reason: 'running on a host without a sandbox' };
    assert.deepStrictEqual(pe.validate(p), []);
    p.rules['module-grants-read-only'] = { mode: 'off', reason: 'I trust every module I load here' };
    assert.ok(pe.validate(p).some((x) => /^conflict:/.test(x)));
});

test('checks: panel exposure, sandbox, grants and external reports are evaluated from the real config', () => {
    assert.strictEqual(row(ev({}), 'panel-local-only').status, 'pass');
    const open = ev({ web: { enabled: true, host: '0.0.0.0', behindTlsProxy: true } });
    assert.strictEqual(row(open, 'panel-local-only').status, 'violation');
    assert.ok(row(open, 'panel-local-only').blocking && open.blocking.length === 1);
    const mods = { modules: [{ path: 'm.js', grant: ['farmRead'] }] };
    assert.strictEqual(row(ev(mods), 'outside-modules-sandboxed').status, 'unknown');
    assert.strictEqual(row(ev(mods, undefined, { sandboxLevel: 'supported' }), 'outside-modules-sandboxed').status, 'pass');
    assert.strictEqual(row(ev(mods, undefined, { sandboxLevel: 'unsupported' }), 'outside-modules-sandboxed').status, 'violation');
    assert.strictEqual(row(ev({ modules: [{ path: 'm.js', grant: ['farmRead', 'profileNames'] }] }), 'module-grants-read-only').status, 'violation');
    const chat = ev({ notify: { telegram: { enabled: true, botToken: '123456789:AAabcdefghijklmnopqrstuvwxyz012345', chatId: '1' } } });
    assert.strictEqual(row(chat, 'external-reports-off').status, 'violation');
    assert.strictEqual(row(chat, 'external-reports-off').blocking, false, 'default mode is warn, so it reports and does not block');
    const off = pe.defaults(); off.rules['panel-local-only'] = { mode: 'off', reason: 'tunnel handled outside, documented' };
    assert.strictEqual(row(ev({ web: { enabled: true, host: '0.0.0.0', behindTlsProxy: true } }, off), 'panel-local-only').status, 'off');
    assert.strictEqual(row(pe.evaluate(pe.defaults(), { config: null, root: ROOT }), 'panel-local-only').status, 'unknown');
});

test('built-in rules name evidence files that exist; a missing file makes the rule "unknown", never "built-in"', () => {
    const r = ev({});
    for (const b of pe.RULES.filter((x) => x.kind === 'built-in')) { assert.strictEqual(row(r, b.id).status, 'built-in'); for (const e of b.evidence) assert.ok(fs.existsSync(path.join(ROOT, e)), e); }
    const none = pe.evaluate(pe.defaults(), { config: validate({}), root: path.join(os.tmpdir(), 'nowhere-' + process.pid) });
    assert.ok(none.rows.filter((x) => x.kind === 'built-in').every((x) => x.status === 'unknown'));
});

test('save/rollback: revisions count up, the old one is kept, bad policies are refused, damaged file falls back to safe defaults', () => {
    const dir = tmp();
    assert.strictEqual(pe.read(dir).source, 'defaults');
    let r = pe.setMode(dir, 'external-reports-off', 'enforce'); assert.ok(r.ok && r.rev === 1);
    r = pe.setMode(dir, 'strict-offline-available', 'warn'); assert.ok(r.ok && r.rev === 2);
    assert.strictEqual(pe.read(dir).policy.rules['external-reports-off'].mode, 'enforce');
    assert.deepStrictEqual(pe.historyList(dir), ['policy-000001']);
    assert.ok(!pe.setMode(dir, 'panel-local-only', 'off', 'short').ok);
    assert.ok(!pe.setMode(dir, 'nope', 'warn').ok);
    assert.strictEqual(pe.read(dir).policy.rev, 2);
    r = pe.rollback(dir); assert.ok(r.ok && r.rev === 3);
    assert.strictEqual(pe.read(dir).policy.rules['strict-offline-available'].mode, 'off');
    assert.ok(!pe.rollback(dir, 99).ok);
    fs.writeFileSync(path.join(dir, pe.FILE), '{ not json');
    const dmg = pe.read(dir); assert.ok(dmg.source === 'damaged' && dmg.policy.rules['panel-local-only'].mode === 'enforce');
    fs.writeFileSync(path.join(dir, pe.FILE), JSON.stringify({ v: 1, rev: 1, rules: { 'panel-local-only': { mode: 'nope' } } }));
    assert.strictEqual(pe.read(dir).source, 'invalid');
    for (let i = 0; i < 14; i++) pe.setMode(dir, 'external-reports-off', i % 2 ? 'warn' : 'enforce');
    assert.ok(pe.historyList(dir).length <= 10);
    assert.strictEqual(fs.statSync(path.join(dir, pe.FILE)).mode & 0o777, 0o600);
});

test('config preview carries the policy result: an enforced violation in the proposal blocks apply', () => {
    const polCheck = (cfg) => pe.evaluate(pe.defaults(), { config: cfg, root: ROOT });
    const bad = cp.preview({ beforeRaw: {}, proposedRaw: { web: { enabled: true, host: '0.0.0.0', behindTlsProxy: true } }, validateRaw: validate, policyCheck: polCheck });
    assert.deepStrictEqual(bad.policy.blocking, ['panel-local-only']);
    assert.deepStrictEqual(cp.preview({ beforeRaw: {}, proposedRaw: { idle: { batchSize: 3 } }, validateRaw: validate, policyCheck: polCheck }).policy.blocking, []);
    assert.strictEqual(cp.preview({ beforeRaw: {}, proposedRaw: {}, validateRaw: validate }).policy, null);
});

test('CLI: status, dry-run, set with --yes, explain, rollback, and a blocked config apply', () => {
    const dir = tmp();
    const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { encoding: 'utf8', timeout: 60000, env: { ...process.env, VSA_IDLE_DIR: dir, VSA_KEY_DIR: path.join(dir, 'keys') } });
    let r = run('policy'); assert.strictEqual(r.status, 0, r.stderr); assert.ok(r.stdout.includes('panel-local-only') && r.stdout.includes('BUILT-IN'));
    r = run('policy', 'set', 'external-reports-off', 'enforce', '--dry-run'); assert.ok(r.stdout.includes('DRY RUN')); assert.ok(!fs.existsSync(path.join(dir, 'policy.json')));
    assert.notStrictEqual(run('policy', 'set', 'external-reports-off', 'enforce').status, 0);
    assert.strictEqual(run('policy', 'set', 'external-reports-off', 'enforce', '--yes').status, 0);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'policy.json'), 'utf8')).rules['external-reports-off'].mode, 'enforce');
    assert.ok(run('policy', 'explain', 'panel-local-only').stdout.includes('The web panel is never public'));
    assert.strictEqual(run('policy', 'explain', 'nope').status, 2);
    // an enforced rule that the proposal violates blocks apply
    const prop = path.join(dir, 'p.json');
    fs.writeFileSync(prop, JSON.stringify({ notify: { telegram: { enabled: true, botToken: '123456789:AAabcdefghijklmnopqrstuvwxyz012345', chatId: '1' } } }));
    r = run('config', 'apply', prop, '--yes', '--confirm-critical');
    assert.strictEqual(r.status, 3); assert.ok(/Blocked by policy/.test(r.stderr + r.stdout));
    assert.ok(!fs.existsSync(path.join(dir, 'config.json')));
    assert.strictEqual(run('policy', 'rollback', '--yes').status, 3, 'no earlier revision yet');
    assert.strictEqual(run('policy', 'set', 'strict-offline-available', 'warn', '--yes').status, 0);
    assert.strictEqual(run('policy', 'rollback', '--yes').status, 0);
    assert.strictEqual(JSON.parse(run('policy', '--json').stdout).rows.length, pe.RULES.length);
});

test('module-grants-read-only: read views and brokered grants pass (and brokered ones are named); anything else violates', () => {
    const r = (grant) => row(ev({ modules: [{ path: '/x/modules/some-mod', grant }] }), 'module-grants-read-only');
    for (const g of ['farmRead', 'statsRead', 'accountStatusRead', 'resourceRead', 'fileRead']) assert.strictEqual(r([g]).status, 'pass', g);
    const b = r(['network', 'events']);
    assert.strictEqual(b.status, 'pass'); assert.match(b.explanation, /brokered: some-mod: network, some-mod: events/);
    for (const g of ['tokens', 'sessions', 'twofa', 'guard', 'profileNames']) { assert.strictEqual(r(['farmRead', g]).status, 'violation', g); assert.strictEqual(r(['farmRead', g]).blocking, true); }
});
