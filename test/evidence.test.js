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
const ev = require('../src/evidence');

const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'vsa-idle.js');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-ev-'));
const fakeVault = () => ({ seal: (d, a, t) => 'vsa-enc1.' + Buffer.from(a + '|' + t).toString('base64'), open: (d, a, s) => { const x = Buffer.from(s.slice(9), 'base64').toString(); assert.ok(x.startsWith(a + '|')); return x.slice(a.length + 1); } });

test('the shipped claims are consistent: every mechanism file and test file exists, every claim states limits, no overpromising words', () => {
    const r = ev.load(ROOT);
    assert.deepStrictEqual(r.problems, []);
    assert.ok(r.claims.length >= 12);
    for (const c of r.claims) assert.ok(c.limits.length >= 1 && c.tests.length >= 1);
});

test('load rejects: missing files, a claim without limits or mechanism, duplicate ids, promising wording', () => {
    const root = tmp(); fs.mkdirSync(path.join(root, 'test')); fs.writeFileSync(path.join(root, 'test', 'a.test.js'), ''); fs.writeFileSync(path.join(root, 'm.js'), '');
    const good = { id: 'good-claim', claim: 'A sentence that says what is claimed.', mechanism: [{ file: 'm.js', what: 'does the enforcing here' }], tests: ['a.test.js'], limits: ['a limit that is clearly stated'] };
    const put = (claims) => fs.writeFileSync(path.join(root, ev.CLAIMS_FILE), JSON.stringify({ claims }));
    put([good]); assert.deepStrictEqual(ev.load(root).problems, []);
    put([{ ...good, mechanism: [{ file: 'nope.js', what: 'does the enforcing here' }] }]); assert.ok(ev.load(root).problems[0].includes('does not exist'));
    put([{ ...good, tests: ['../x.js'] }]); assert.ok(ev.load(root).problems.length);
    put([{ ...good, limits: [] }]); assert.ok(ev.load(root).problems.some((p) => /limit/.test(p)));
    put([{ ...good, mechanism: [] }]); assert.ok(ev.load(root).problems.some((p) => /mechanism/.test(p)));
    put([good, good]); assert.ok(ev.load(root).problems.some((p) => /duplicate/.test(p)));
    put([{ ...good, claim: 'This makes every account completely safe from bans.' }]); assert.ok(ev.load(root).problems.some((p) => /promises more/.test(p)));
    put([{ ...good, id: 'Bad ID' }]); assert.ok(ev.load(root).problems.length);
    fs.rmSync(path.join(root, ev.CLAIMS_FILE)); assert.ok(ev.load(root).problems.length);
});

test('status keeps the sources apart: RUN HERE beats RELEASE, an old run is STALE, nothing is NOT RUN, a failure is FAIL', () => {
    const c = { id: 'x' };
    const rel = { version: '1.0.0', madeAt: 't', tests: 10, pass: 10, fail: 0 };
    assert.strictEqual(ev.status(c, {}, null, '1.0.0').verdict, 'NOT RUN');
    let s = ev.status(c, {}, rel, '1.0.0'); assert.ok(s.source === 'RELEASE' && s.verdict === 'PASS' && /not run on this machine/.test(s.detail));
    assert.strictEqual(ev.status(c, {}, rel, '1.1.0').verdict, 'NOT RUN', 'a release result for another version says nothing');
    const run = (o) => ({ x: { id: 'x', version: '1.0.0', at: 'now', node: 'v22', platform: 'linux/x64', pass: 3, fail: 0, files: ['a'], ...o } });
    s = ev.status(c, run({}), rel, '1.0.0'); assert.ok(s.source === 'RUN HERE' && s.verdict === 'PASS');
    assert.strictEqual(ev.status(c, run({ fail: 1 }), rel, '1.0.0').verdict, 'FAIL');
    assert.strictEqual(ev.status(c, run({ pass: 0 }), rel, '1.0.0').verdict, 'FAIL', 'zero tests run is not a pass');
    assert.strictEqual(ev.status(c, run({ version: '0.9.0' }), rel, '1.0.0').verdict, 'STALE');
    assert.strictEqual(ev.status(c, {}, { ...rel, fail: 2 }, '1.0.0').verdict, 'FAIL');
});

test('signing: a signed report verifies, any change breaks it, an unsigned one says so, a key is never replaced silently, the private key is stored sealed', () => {
    const dir = tmp(); const vault = fakeVault();
    assert.strictEqual(ev.keyInfo(dir), null);
    assert.throws(() => ev.sign(dir, vault, { a: 1 }), /No signing key/);
    const k = ev.createKey(dir, vault);
    assert.throws(() => ev.createKey(dir, vault), /already exists/);
    assert.ok(!fs.readFileSync(path.join(dir, ev.KEY_FILE), 'utf8').includes('PRIVATE KEY'), 'the private key is not in plain text');
    assert.strictEqual(fs.statSync(path.join(dir, ev.KEY_FILE)).mode & 0o777, 0o600);
    const doc = ev.sign(dir, vault, { b: [1, 2], a: { z: 1, y: 2 } });
    assert.deepStrictEqual(ev.verifyReport(doc), { state: 'valid', fingerprint: k.fingerprint });
    const copy = JSON.parse(JSON.stringify(doc)); assert.strictEqual(ev.verifyReport(copy).state, 'valid');
    copy.report.a.z = 2; assert.strictEqual(ev.verifyReport(copy).state, 'invalid');
    const swapped = JSON.parse(JSON.stringify(doc)); swapped.signature.fingerprint = 'ffffffffffffffff'; assert.strictEqual(ev.verifyReport(swapped).state, 'invalid');
    const reordered = JSON.parse(JSON.stringify({ report: { a: { y: 2, z: 1 }, b: [1, 2] }, signature: doc.signature })); assert.strictEqual(ev.verifyReport(reordered).state, 'valid', 'key order does not matter');
    assert.strictEqual(ev.verifyReport({ report: {} }).state, 'unsigned');
    assert.strictEqual(ev.verifyReport(null).state, 'invalid');
    assert.strictEqual(ev.verifyReport({ report: {}, signature: { publicKey: 'x', value: 'y' } }).state, 'invalid');
});

test('buildReport: lists differences (failed checks, violated policy, failing claims), carries the notice, no free text from outside', () => {
    const claims = [{ id: 'c1', claim: 'A sentence that says what is claimed.', limits: ['l'], tests: ['t'] }];
    const r = ev.buildReport({ version: '1.0.0', integrity: 'differs', node: 'v22', platform: 'linux/x64', accounts: 3, checks: [{ name: 'A', status: 'ok' }, { name: 'B', status: 'warn' }], policy: [{ id: 'p', mode: 'enforce', status: 'violation' }] }, claims, { c1: { id: 'c1', version: '1.0.0', at: 't', node: 'n', platform: 'p', pass: 1, fail: 1, files: ['t'] } }, null, () => new Date('2026-12-02T00:00:00Z'));
    assert.deepStrictEqual(r.differences.map((d) => d.kind).sort(), ['check', 'claim', 'integrity', 'policy']);
    assert.ok(/not a security certificate/.test(r.notice) && r.accounts === 3 && r.madeAt === '2026-12-02T00:00:00.000Z');
});

test('CLI: list/show/report/key/check-report work; the report holds no secret, login or key material; a tampered report is rejected', () => {
    const dir = tmp();
    const env = { ...process.env, VSA_IDLE_DIR: dir, VSA_KEY_DIR: path.join(dir, 'keys') };
    const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { encoding: 'utf8', timeout: 90000, env });
    const canary = 'CANARY-passphrase-should-never-appear-0123456789';
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ backup: { password: canary } }));
    fs.writeFileSync(path.join(dir, 'tokens.json'), JSON.stringify({ canarylogin: 'tok' }));
    let r = run('evidence'); assert.strictEqual(r.status, 0, r.stderr); assert.ok(r.stdout.includes('modules-no-tokens'));
    r = run('evidence', 'show', 'secrets-sealed'); assert.ok(r.stdout.includes('Enforced by:') && r.stdout.includes('Does NOT cover:'));
    assert.strictEqual(run('evidence', 'show', 'nope').status, 2);
    assert.ok(run('evidence', 'key').stdout.includes('No signing key'));
    assert.notStrictEqual(run('evidence', 'report', '--sign', '--out', path.join(dir, 'r0.json')).status, 0, 'no key yet');
    r = run('evidence', 'key', 'create'); assert.strictEqual(r.status, 0, r.stderr + r.stdout);
    const out = path.join(dir, 'report.json');
    r = run('evidence', 'report', '--sign', '--out', out); assert.strictEqual(r.status, 0, r.stderr + r.stdout);
    const text = fs.readFileSync(out, 'utf8');
    assert.ok(!text.includes(canary) && !text.includes('canarylogin') && !text.includes('PRIVATE KEY') && !/tok\b/.test('') );
    const doc = JSON.parse(text); assert.ok(doc.report.claims.length >= 12 && doc.report.accounts === 1 && doc.signature.alg === 'ed25519');
    assert.ok(run('evidence', 'check-report', out).stdout.startsWith('VALID'));
    doc.report.accounts = 99; fs.writeFileSync(out, JSON.stringify(doc));
    r = run('evidence', 'check-report', out); assert.strictEqual(r.status, 3); assert.ok(r.stdout.includes('INVALID'));
    fs.writeFileSync(path.join(dir, 'u.json'), JSON.stringify({ report: {} })); assert.ok(run('evidence', 'check-report', path.join(dir, 'u.json')).stdout.includes('not signed'));
});

test('runClaim runs the named test files in isolation and counts passes and failures', async () => {
    const root = tmp(); fs.mkdirSync(path.join(root, 'test'));
    fs.writeFileSync(path.join(root, 'test', 'ok.test.js'), "const t=require('node:test');t('a',()=>{});t('b',()=>{});");
    fs.writeFileSync(path.join(root, 'test', 'bad.test.js'), "const t=require('node:test');t('c',()=>{});t('d',()=>{throw new Error('x')});");
    const good = await ev.runClaim(root, { id: 'g', tests: ['ok.test.js'] }, { version: '1.0.0' });
    assert.ok(good.pass === 2 && good.fail === 0, JSON.stringify(good));
    const bad = await ev.runClaim(root, { id: 'b', tests: ['bad.test.js'] }, { version: '1.0.0' });
    assert.ok(bad.pass === 1 && bad.fail === 1, JSON.stringify(bad));
    const none = await ev.runClaim(root, { id: 'n', tests: ['missing.test.js'] }, { version: '1.0.0' });
    assert.ok(none.pass === 0, 'a missing test file never counts as a pass');
    const dir = tmp(); ev.saveResult(dir, good); assert.strictEqual(ev.readResults(dir).g.pass, 2);
});
