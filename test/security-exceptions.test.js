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
const se = require('../src/security-exceptions');

const ROOT = path.join(__dirname, '..');
const NOW = Date.parse('2026-12-01T12:00:00Z');
const good = () => ({ id: 'EXC-001', kind: 'design-limit', title: 'A thing that is accepted', component: 'src/x.js', versions: { from: '0.1.0', to: null }, reason: 'A written reason that is longer than forty characters for sure.', owner: 'maintainer', risk: { level: 'low', impact: 'something small can happen here', likelihood: 'it needs several other things to go wrong' }, compensating: ['a limit that reduces it'], reviewed: '2026-11-30', reviewBy: '2027-01-30', expires: '2027-02-28' });
const ev = (e, now = NOW) => se.evaluateExceptions({ exceptions: [e] }, now);

test('the shipped registry and risk cards are valid, nothing is expired, and the audit allowlist agrees with it', () => {
    const r = se.load(ROOT);
    assert.deepStrictEqual(r.problems, []);
    assert.deepStrictEqual(se.blockers(r), [], 'an expired exception or an overdue review blocks the release: review it again or fix the cause');
    const allow = JSON.parse(fs.readFileSync(path.join(ROOT, 'audit-allowlist.json'), 'utf8'));
    assert.deepStrictEqual(se.crossCheckAudit(r.exceptions, allow), []);
    assert.ok(r.exceptions.length >= 8 && r.features.length >= 14);
});

test('status follows the dates: ok, expiring within 30 days, review due, expired', () => {
    const at = (iso) => ev(good(), Date.parse(iso)).exceptions[0].status;
    assert.strictEqual(at('2026-12-01T00:00:00Z'), 'ok');
    assert.strictEqual(at('2027-01-20T00:00:00Z'), 'ok');
    assert.strictEqual(at('2027-02-05T00:00:00Z'), 'review-due');
    assert.strictEqual(ev({ ...good(), reviewBy: '2027-02-27' }, Date.parse('2027-02-10T00:00:00Z')).exceptions[0].status, 'expiring');
    assert.strictEqual(at('2027-03-01T00:00:00Z'), 'expired');
    const blocked = se.blockers(ev(good(), Date.parse('2027-03-01T00:00:00Z')));
    assert.ok(blocked.length === 1 && blocked[0].includes('expired on 2027-02-28'));
});

test('every required field, a wrong date order, a lifetime that is too long and score language are rejected', () => {
    const bad = (mut) => ev({ ...good(), ...mut }).problems.length > 0;
    for (const m of [{ id: 'X1' }, { kind: 'nope' }, { title: '' }, { component: '' }, { reason: 'too short' }, { owner: '' }, { versions: {} }, { risk: { level: 'low' } }, { risk: { level: 'huge', impact: 'something small can happen', likelihood: 'it needs other things' } }, { compensating: [] }, { compensating: ['x'] }, { reviewed: 'yesterday' }, { expires: '2026-11-01' }, { reviewBy: '2027-06-01' }, { reviewBy: '2026-01-01' }]) assert.ok(bad(m), JSON.stringify(m));
    assert.ok(bad({ kind: 'dependency-advisory', expires: '2027-06-30' }), 'a dependency advisory may last 120 days at most');
    assert.ok(!bad({ kind: 'design-limit', expires: '2027-06-30' }));
    assert.ok(bad({ risk: { level: 'low', impact: 'this is 99% safe for everyone', likelihood: 'it needs several things' } }), 'no "99% safe"');
    assert.ok(bad({ risk: { level: 'low', impact: 'a security score of high', likelihood: 'it needs several things' } }));
    assert.ok(se.evaluateExceptions({ exceptions: [good(), good()] }, NOW).problems.some((p) => p.includes('duplicate')));
    assert.ok(se.evaluateExceptions({}, NOW).problems.length);
});

test('risk cards: every field is required, named test files must exist, no scores', () => {
    const card = () => ({ id: 'x', name: 'A feature', data: ['some data here'], access: ['someone with access'], network: ['no network use at all'], impact: 'a misuse could do something specific', safeguards: ['a safeguard that exists'], tests: ['guarantees.test.js'], limits: ['a limit that is stated'] });
    assert.deepStrictEqual(se.evaluateRisks({ features: [card()] }, ROOT), []);
    assert.ok(se.evaluateRisks({ features: [{ ...card(), tests: ['nope.test.js'] }] }, ROOT)[0].includes('does not exist'));
    assert.ok(se.evaluateRisks({ features: [{ ...card(), tests: ['../guarantees.test.js'] }] }, ROOT).length, 'no path tricks');
    for (const k of ['data', 'access', 'network', 'safeguards', 'limits']) assert.ok(se.evaluateRisks({ features: [{ ...card(), [k]: [] }] }, ROOT).length, k);
    assert.ok(se.evaluateRisks({ features: [{ ...card(), impact: 'short' }] }, ROOT).length);
    assert.ok(se.evaluateRisks({ features: [{ ...card(), limits: ['this is 100% secure'] }] }, ROOT).length);
    assert.ok(se.evaluateRisks({ features: [card(), card()] }, ROOT).some((p) => p.includes('duplicate')));
});

test('the cross check finds an advisory accepted in only one of the two files, or with different expiry', () => {
    const e = { ...good(), id: 'EXC-009', kind: 'dependency-advisory', source: 'GHSA-aaaa-bbbb-cccc', expires: '2027-02-28' };
    assert.deepStrictEqual(se.crossCheckAudit([e], { allow: [{ id: 'ghsa-aaaa-bbbb-cccc', expires: '2027-02-28' }] }), []);
    assert.ok(se.crossCheckAudit([e], { allow: [{ id: 'GHSA-aaaa-bbbb-cccc', expires: '2027-01-01' }] })[0].includes('expires'));
    assert.ok(se.crossCheckAudit([], { allow: [{ id: 'GHSA-aaaa-bbbb-cccc', expires: '2027-02-28' }] })[0].includes('no entry'));
    assert.ok(se.crossCheckAudit([e], { allow: [] })[0].includes('not in audit-allowlist'));
});

test('the exceptions in the registry that claim a limit really have what they say (a few spot checks against the code)', () => {
    const ex = Object.fromEntries(se.load(ROOT).exceptions.map((e) => [e.id, e]));
    assert.ok(/communityDefault/.test(fs.readFileSync(path.join(ROOT, 'src', 'account-scope.js'), 'utf8')) && ex['EXC-007']);
    assert.ok(/lockRewritten/.test(fs.readFileSync(path.join(ROOT, 'src', 'integrity.js'), 'utf8')) && ex['EXC-008']);
    assert.ok(/MemoryMax/.test(fs.readFileSync(path.join(ROOT, 'deploy', 'systemd', 'vsa-idle.service'), 'utf8')) && ex['EXC-006']);
    assert.ok(/npm ci/.test(fs.readFileSync(path.join(ROOT, 'deploy', 'deploy.sh'), 'utf8')));
});

test('CLI: exceptions and risks print, and the release gate script passes now', () => {
    const run = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'bin', 'vsa-idle.js'), ...a], { encoding: 'utf8', timeout: 30000, env: process.env });
    let r = run('exceptions'); assert.strictEqual(r.status, 0, r.stderr); assert.ok(r.stdout.includes('EXC-004') && r.stdout.includes('no "percent secure"'));
    assert.strictEqual(JSON.parse(run('exceptions', '--json').stdout).exceptions.length >= 8, true);
    r = run('risks'); assert.ok(r.stdout.includes('backup')); r = run('risks', 'backup'); assert.ok(r.stdout.includes('limits:'));
    assert.strictEqual(run('risks', 'nope').status, 1);
    assert.strictEqual(spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'check-exceptions.js')], { encoding: 'utf8' }).status, 0);
});
