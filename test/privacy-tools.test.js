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
const ss = require('../src/secret-scan');
const sb = require('../src/support-bundle');
const up = require('../src/uninstall-plan');
const dg = require('../src/data-governance');

const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'vsa-idle.js');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-pt-'));
const JWT = 'eyJhbGciOiJIUzI1NiJ9.' + 'abcdefghijklmnop.' + 'ZZZZZZZZZZ';
const SAMPLES = {
    jwt: 'token ' + JWT, bearer: 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123', 'chat-bot-token': 'bot 123456789:AAabcdefghijklmnopqrstuvwxyz012345',
    'api-token': 'key vsa_' + 'A'.repeat(30), 'steam-cookie': 'steamLoginSecure=76561198000000000%7C%7Cabcdefghij', 'private-key': '-----BEGIN PRIVATE KEY-----',
    'guard-secret': '"shared_secret": "abcdefgh12345678=="', 'plain-password': '"password": "hunter2hunter2"', steamid: 'id 76561198012345678'
};

test('every detector fires on its sample; sealed values and ordinary text do not; findings never hold the whole secret', () => {
    for (const d of ss.DETECTORS) {
        const f = ss.scanText(SAMPLES[d.id]);
        assert.ok(f.some((x) => x.id === d.id), d.id + ' did not fire');
        for (const x of f) assert.ok(x.sample.length < 14 && !JSON.stringify(f).includes(SAMPLES[d.id].slice(-12)), 'the sample must be masked: ' + x.sample);
    }
    assert.deepStrictEqual(ss.scanText('{"password": "vsa-enc1.AAAA", "note": "hello world", "n": 12345678}'), []);
    assert.deepStrictEqual(ss.scanText('2026-12-02 12:30:11 [INFO] farming 3 games'), []);
    assert.strictEqual(ss.scanText('x\ny ' + JWT)[0].line, 2);
    assert.strictEqual(ss.scanText('the value CANARY-0123456789 here', { canary: 'CANARY-0123456789' })[0].kind, 'canary');
});

test('scan walks folders: finds secrets, canaries and crash dumps; does not follow links; respects skip, size and file limits', () => {
    const dir = tmp(); const outside = tmp();
    fs.mkdirSync(path.join(dir, 'sub'));
    fs.writeFileSync(path.join(dir, 'sub', 'a.json'), '{"password": "hunter2hunter2"}');
    fs.writeFileSync(path.join(dir, 'b.txt'), 'nothing here');
    fs.writeFileSync(path.join(dir, 'core.1234'), 'dump'); fs.writeFileSync(path.join(dir, 'report.20261202.101010.1.0.001.json'), '{}');
    fs.writeFileSync(path.join(outside, 'secret.txt'), SAMPLES['api-token']); fs.symlinkSync(outside, path.join(dir, 'link'));
    fs.writeFileSync(path.join(dir, 'bin.dat'), Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from('CANARY-ABCDEFGH-1')]));
    const r = ss.scan([dir], { canary: 'CANARY-ABCDEFGH-1' });
    assert.ok(r.findings.some((f) => f.id === 'plain-password' && f.file.endsWith('a.json') && f.line === 1));
    assert.ok(r.findings.some((f) => f.id === 'canary' && f.file.endsWith('bin.dat')), 'a canary is found even in a binary file');
    assert.ok(!r.findings.some((f) => f.id === 'api-token'), 'a link is not followed');
    assert.ok(r.skipped.some((s) => /link.*not followed/.test(s)));
    assert.strictEqual(r.crashDumps.length, 2);
    assert.strictEqual(ss.scan([dir], { skip: (p) => p.endsWith('sub') }).findings.some((f) => f.id === 'plain-password'), false);
    assert.ok(ss.scan([dir], { maxBytes: 5 }).skipped.some((s) => /larger than/.test(s)));
    assert.strictEqual(ss.scan([dir], { maxFiles: 2 }).truncated, true);
    assert.deepStrictEqual(ss.scan([path.join(dir, 'missing')]).findings, []);
});

test('support bundle: replaces logins, SteamIDs, IPs, tokens and home folders, keeps only allow-listed config text, blocks what a pattern still sees', () => {
    const facts = {
        version: '1.0.0', node: 'v22', platform: 'linux/x64', accounts: ['mylogin_alpha', 'second_login_b'],
        configRaw: { idle: { mode: 'all', activeHours: { from: '22:00', to: '07:00' }, selectedApps: [730, 440] }, ui: { language: 'pl', timeZone: 'Europe/Warsaw' }, web: { host: '127.0.0.1', port: 8787 }, notify: { telegram: { botToken: '123456789:AAabcdefghijklmnopqrstuvwxyz012345', chatId: '99' } }, backup: { password: 'hunter2hunter2-long' }, accountSettings: { mylogin_alpha: { note: 'my secret note', group: 'family' } }, modules: [{ path: '/home/denis/mods/my-module/index.js', grant: ['farmRead'] }] },
        sections: { 'checks.txt': 'Login mylogin_alpha valid; steam id 76561198012345678 from 203.0.113.9 at /home/denis/apps\ncookie=abc steamLoginSecure=zzzzzzzzzzzzzz\n', 'bad.txt': '-----BEGIN PRIVATE KEY-----\nMIIB\n' }
    };
    const b = sb.build(facts);
    const all = JSON.stringify(b.files);
    for (const leak of ['mylogin_alpha', 'second_login_b', '76561198012345678', '203.0.113.9', '/home/denis', 'AAabcdefghijklmnop', 'hunter2hunter2', 'my secret note', 'family', 'steamLoginSecure=zzz']) assert.ok(!all.includes(leak), 'leaked: ' + leak);
    const cfg = JSON.parse(b.files['config-redacted.json']);
    assert.strictEqual(cfg.ui.language, 'pl'); assert.strictEqual(cfg.web.port, 8787); assert.deepStrictEqual(cfg.idle.selectedApps, [730, 440]);
    assert.strictEqual(cfg.notify.telegram.botToken, '[secret removed]');
    assert.ok(Object.keys(cfg.accountSettings)[0].startsWith('account-1 (my***a)'));
    assert.strictEqual(cfg.modules[0].path, '[module] index.js');
    assert.ok(b.report.blocked.some((x) => x.file === 'bad.txt') && !('bad.txt' in b.files));
    assert.ok(b.report.removed['checks.txt'] >= 4);
});

test('support bundle: write refuses odd names; inspect rescans a folder after a hand edit', () => {
    const dir = path.join(tmp(), 'out');
    sb.write(dir, { 'a.txt': 'fine' });
    assert.strictEqual(fs.statSync(path.join(dir, 'a.txt')).mode & 0o777, 0o600);
    assert.throws(() => sb.write(dir, { '../x': 'no' }), /bad file name/);
    assert.deepStrictEqual(sb.inspect(dir).findings, []);
    fs.appendFileSync(path.join(dir, 'a.txt'), '\n' + SAMPLES['chat-bot-token']);
    const r = sb.inspect(dir); assert.strictEqual(r.findings[0].id, 'chat-bot-token'); assert.strictEqual(r.findings[0].file, 'a.txt');
});

test('uninstall plan: lists the data folder with classes, flags unknown files, keeps keys and program folders out of "remove" unless allowed', () => {
    const data = tmp(); const keys = tmp(); const app = tmp(); const inv = dg.load(ROOT).inventory;
    fs.writeFileSync(path.join(data, 'tokens.json'), 'vsa-enc1.xx'); fs.writeFileSync(path.join(data, 'stats.json'), '{}'); fs.writeFileSync(path.join(data, 'mine.txt'), 'x'); fs.mkdirSync(path.join(data, 'artwork')); fs.writeFileSync(path.join(data, 'artwork', 'avatar-abc.jpg'), 'x');
    fs.writeFileSync(path.join(keys, 'sessions.key'), 'k');
    const facts = { dataDir: data, keyDir: keys, appRoot: app, tmp: tmp(), procRoot: null, systemdDirs: [], inventory: inv };
    const p = up.plan(facts);
    const byId = Object.fromEntries(p.items.map((x) => [x.id, x]));
    assert.strictEqual(byId['data:tokens.json'].class, 'Secret'); assert.strictEqual(byId['data:mine.txt'].class, 'unclassified'); assert.strictEqual(byId['data:artwork/'].files, 1);
    assert.ok(byId.keys && byId.keys.needsFlag === '--include-keys' && byId['program:' + path.basename(app)].removable === false);
    let r = up.remove(facts, p, ['data:stats.json', 'keys', 'program:' + path.basename(app), 'data:nope']);
    assert.deepStrictEqual(r.removed, ['data:stats.json']); assert.strictEqual(r.refused.length, 3);
    assert.ok(fs.existsSync(path.join(keys, 'sessions.key')) && fs.existsSync(app));
    r = up.remove(facts, p, ['keys'], { includeKeys: true }); assert.deepStrictEqual(r.removed, ['keys']); assert.ok(!fs.existsSync(keys));
});

test('uninstall export: writes your data without any secret, refuses a non-empty or inside-data folder, lists what was left out', () => {
    const data = tmp(); const out = path.join(tmp(), 'export');
    fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ idle: { batchSize: 3 }, backup: { password: 'hunter2hunter2-long' }, notify: { telegram: { botToken: '123456789:AAabcdefghijklmnopqrstuvwxyz012345' } } }));
    fs.writeFileSync(path.join(data, 'stats.json'), '{"days":{}}'); fs.writeFileSync(path.join(data, 'tokens.json'), 'vsa-enc1.secret');
    const r = up.exportData(data, out);
    assert.deepStrictEqual(fs.readdirSync(out).sort(), ['MANIFEST.txt', 'config.json', 'stats.json']);
    const all = fs.readdirSync(out).map((n) => fs.readFileSync(path.join(out, n), 'utf8')).join('\n');
    assert.ok(!all.includes('hunter2') && !all.includes('AAabcdef') && !all.includes('vsa-enc1.secret'));
    assert.ok(/NOT exported/.test(fs.readFileSync(path.join(out, 'MANIFEST.txt'), 'utf8')) && r.left.length >= 2);
    assert.throws(() => up.exportData(data, out), /not empty/);
    assert.throws(() => up.exportData(data, path.join(data, 'inside')), /outside the data folder/);
});

test('CLI end to end: canary scan, support bundle, uninstall plan/export/remove with its confirmations', () => {
    const dir = tmp(); const keyDir = path.join(dir, 'keys');
    const env = { ...process.env, VSA_IDLE_DIR: path.join(dir, 'data'), VSA_KEY_DIR: keyDir };
    fs.mkdirSync(path.join(dir, 'data'), { mode: 0o700 });
    // `uninstall` refuses while ANY vsa-idle process runs on the machine. Other test files start the program at the same time, so a refusal that
    // names a running process is retried a few times instead of failing the test by chance.
    const run = (...a) => {
        let r;
        for (let i = 0; i < 8; i++) {
            r = spawnSync(process.execPath, [BIN, ...a], { encoding: 'utf8', timeout: 90000, env });
            if (a[0] !== 'uninstall' || r.status === 0 || !/running/i.test(r.stdout + r.stderr)) break;
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);
        }
        return r;
    };
    const canary = 'CANARY-pass-0123456789-xyz';
    fs.writeFileSync(path.join(dir, 'data', 'config.json'), JSON.stringify({ backup: { password: canary } }), { mode: 0o600 });
    fs.writeFileSync(path.join(dir, 'data', 'stats.json'), '{}', { mode: 0o600 });
    let r = run('scan-secrets', '--path', path.join(dir, 'data'), '--canary', canary);
    assert.strictEqual(r.status, 3); assert.ok(r.stdout.includes('[CANARY]') && r.stdout.includes('plain-password') && !r.stdout.includes(canary));
    assert.strictEqual(run('scan-secrets', '--path', path.join(dir, 'data'), '--canary', 'short').status, 2);
    fs.writeFileSync(path.join(dir, 'data', 'config.json'), '{}', { mode: 0o600 });
    assert.strictEqual(run('scan-secrets', '--path', path.join(dir, 'data')).status, 0);
    r = run('support-bundle'); assert.strictEqual(r.status, 0, r.stderr); assert.ok(r.stdout.includes('checks.txt'));
    assert.notStrictEqual(run('support-bundle', '--out', path.join(dir, 'b1')).status, 0, 'needs --yes');
    assert.strictEqual(run('support-bundle', '--out', path.join(dir, 'b1'), '--yes').status, 0);
    assert.ok(fs.existsSync(path.join(dir, 'b1', 'environment.txt')));
    assert.strictEqual(run('support-bundle', 'inspect', path.join(dir, 'b1')).status, 0);
    assert.ok(run('uninstall', 'plan').stdout.includes('data:stats.json'));
    assert.strictEqual(run('uninstall', 'export', path.join(dir, 'ex')).status, 0);
    assert.notStrictEqual(run('uninstall', 'remove', '--items', 'data:stats.json').status, 0);
    assert.ok(fs.existsSync(path.join(dir, 'data', 'stats.json')));
    r = run('uninstall', 'remove', '--items', 'data:stats.json', '--yes'); assert.strictEqual(r.status, 0, r.stderr + r.stdout); assert.ok(!fs.existsSync(path.join(dir, 'data', 'stats.json')));
    run('vault', 'init');
    r = run('uninstall', 'remove', '--items', 'keys', '--yes', '--include-keys'); assert.strictEqual(r.status, 2, 'keys need the typed phrase'); assert.ok(fs.existsSync(keyDir));
    r = run('uninstall', 'remove', '--items', 'keys', '--yes', '--include-keys', '--confirm', 'DELETE THE KEYS'); assert.strictEqual(r.status, 0, r.stderr + r.stdout); assert.ok(!fs.existsSync(keyDir));
});
