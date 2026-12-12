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
const { spawnSync } = require('node:child_process');
const bl = require('../src/baseline');
const { tmpDir } = require('./helpers-modules');

const root = tmpDir('vsa-baseline-');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const base = () => ({
    config: { web: { enabled: true, host: '127.0.0.1', port: 8787, allowedHosts: [] }, notify: { telegram: { enabled: false, sendBackup: false } }, freeGames: { enabled: false } },
    hasPanelPassword: true, peopleCount: 0, keyRows: [{ domain: 'sessions', ok: true, kid: 'a' }, { domain: 'guard', ok: true, kid: 'b' }], keyDir: '/home/u/keys', dataDir: '/home/u/data',
    plainSecrets: [], sandbox: { level: 'supported', reasons: [] }, integrity: { state: 'ok', differences: [] }, audit: { entries: 3, problems: [], modes: ['hmac'], unverifiable: 0 },
    dataDirMode: 0o40700, platform: 'linux', strictOffline: false, apiTokenCount: 0, sealedData: true
});
const by = (a, id) => a.controls.find((c) => c.id === id);

test('statuses say what evidence there is: a setting alone never becomes "Enforced"', () => {
    const a = bl.assess(base());
    assert.strictEqual(by(a, 'panel-exposure').status, 'Enforced');
    assert.strictEqual(by(a, 'outside-modules').status, 'Enforced');
    assert.strictEqual(by(a, 'module-isolation').status, 'Partial', 'the Node permission model alone is named as partial');
    assert.strictEqual(by(a, 'integrity').status, 'Partial', 'an unsigned manifest is partial');
    assert.strictEqual(by(a, 'audit-log').status, 'Partial');
    assert.strictEqual(by(a, 'update-verification').status, 'Unavailable');
    for (const c of a.controls) assert.ok(bl.STATUSES.includes(c.status), c.id);
    const f = base(); f.sandbox = null; f.integrity = null; f.audit = null; f.dataDirMode = null;
    const n = bl.assess(f);
    for (const id of ['outside-modules', 'integrity', 'audit-log', 'data-folder']) assert.strictEqual(by(n, id).status, 'Not tested', id);
});

test('failures are Failed, not hidden: network panel over plain HTTP, other users on the data folder, bad key, broken chain, changed files', () => {
    const f = base();
    f.config.web.host = '0.0.0.0'; f.dataDirMode = 0o40755; f.keyRows[0] = { domain: 'sessions', ok: false, kid: null, problems: ['The key file can be read by other users.'] };
    f.audit.problems = [{ line: 2 }]; f.integrity = { state: 'differs', differences: [{ file: 'src/a.js' }] }; f.sandbox = { level: 'degraded', reasons: ['bubblewrap is not installed'] };
    const a = bl.assess(f);
    for (const id of ['panel-exposure', 'data-folder', 'vault', 'audit-log', 'integrity', 'outside-modules']) assert.strictEqual(by(a, id).status, 'Failed', id);
    f.config.web.behindTlsProxy = true;
    assert.strictEqual(by(bl.assess(f), 'panel-exposure').status, 'Partial');
    const u = base(); u.sandbox = { level: 'unsupported', reasons: ['no backend'] };
    assert.strictEqual(by(bl.assess(u), 'outside-modules').status, 'Unavailable');
});

test('a fresh install with no key and no sealed data is "Not tested", but a missing key next to sealed data is Failed', () => {
    const f = base(); f.keyRows = [{ domain: 'sessions', ok: false, kid: null, problems: ['not there'] }]; f.sealedData = false;
    assert.strictEqual(by(bl.assess(f), 'vault').status, 'Not tested');
    f.sealedData = true;
    assert.strictEqual(by(bl.assess(f), 'vault').status, 'Failed');
});

test('compare: no baseline means "approved: false"; the listed changes are marked as lowering protection and the rest are plain changes', () => {
    assert.strictEqual(bl.compare(bl.assess(base()), null).approved, false);
    const approved = bl.toFile(bl.assess(base()), { version: '1.0.0' });
    assert.strictEqual(bl.compare(bl.assess(base()), approved).lowered, false);
    const f = base();
    f.config.web.host = '0.0.0.0'; f.config.web.allowedHosts = ['panel.example.org']; f.hasPanelPassword = false; f.config.isolateModules = false;
    f.keyDir = '/mnt/other/keys'; f.config.notify.telegram.enabled = true; f.strictOffline = false; f.apiTokenCount = 2; f.config.web.port = 9000;
    const d = bl.compare(bl.assess(f), approved);
    const m = Object.fromEntries(d.changes.map((c) => [c.key, c]));
    for (const k of ['panel.host', 'panel.allowedHosts', 'panel.password', 'modules.isolation', 'vault.keyDir', 'notify.telegram', 'api.tokens']) assert.strictEqual(m[k].lowers, true, k);
    assert.strictEqual(m['panel.port'].lowers, false, 'a port change is shown but does not lower protection');
    assert.strictEqual(d.lowered, true);
    assert.ok(d.worse.some((w) => w.id === 'panel-exposure'));
});

test('the other direction (more protection) is shown but never marked as lowering; removing an allowed host is fine', () => {
    const start = base(); start.config.web.host = '0.0.0.0'; start.config.web.allowedHosts = ['a.example', 'b.example']; start.config.web.tls = { cert: '/c', key: '/k' }; start.hasPanelPassword = false;
    const approved = bl.toFile(bl.assess(start), { version: '1' });
    const now = base(); now.config.web.allowedHosts = ['a.example'];
    const d = bl.compare(bl.assess(now), approved);
    assert.ok(d.changes.length >= 3);
    assert.ok(d.changes.every((c) => !c.lowers), JSON.stringify(d.changes.filter((c) => c.lowers)));
    assert.strictEqual(d.lowered, false);
});

test('the approved file holds no secret and is private; the CLI approves, shows no difference, then shows a lowering change with exit 3', () => {
    const dir = path.join(root, 'cli'); const keys = path.join(root, 'cli-keys');
    fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(keys, { recursive: true, mode: 0o700 });
    const BIN = path.join(__dirname, '..', 'bin', 'vsa-idle.js');
    const run = (args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', timeout: 30000, env: Object.assign({}, process.env, { VSA_IDLE_DIR: dir, VSA_KEY_DIR: keys }) });
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ web: { enabled: true, host: '127.0.0.1', port: 8799 } }));
    assert.match(run(['baseline', '--no-sandbox-test']).stdout, /No baseline is approved yet/);
    assert.strictEqual(run(['baseline', 'approve', '--no-sandbox-test']).status, 0);
    const file = path.join(dir, 'security-baseline.json');
    assert.strictEqual(fs.statSync(file).mode & 0o077, 0);
    assert.ok(!/password|token|secret/i.test(JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8')).settings).replace(/"panel\.password"|"api\.tokens"/g, '')));
    const same = run(['baseline', '--no-sandbox-test']);
    assert.strictEqual(same.status, 0, same.stdout);
    assert.match(same.stdout, /no difference/);
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ web: { enabled: true, host: '0.0.0.0', port: 8799, insecureHttp: true } }));
    const bad = run(['baseline', '--no-sandbox-test']);
    assert.strictEqual(bad.status, 3);
    assert.match(bad.stdout, /\[LOWERS PROTECTION\] panel\.host: "127\.0\.0\.1" -> "0\.0\.0\.0"/);
    assert.match(run(['audit', 'list']).stdout, /baseline\.approve/);
    fs.writeFileSync(file, '{ broken');
    assert.match(run(['baseline', '--no-sandbox-test']).stdout, /damaged/);
});
