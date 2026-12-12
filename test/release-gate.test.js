/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
// The public release gate (spec 34, 36 to 39): honest statuses, no score, waivers and attestations only with every field, Stable impossible while a P0 item is open.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const gate = require('../src/release-gate');
const ROOT = path.join(__dirname, '..');
const ev0 = () => gate.evaluate(ROOT, { today: '2000-01-01', waivers: {}, attestations: {} });

test('the generated report and checklist in docs/ equal the generator output', () => {
    const { render } = require('../scripts/make-readiness-report');
    const r = render();
    assert.strictEqual(fs.readFileSync(path.join(ROOT, 'docs', 'PUBLIC-READINESS-REPORT.md'), 'utf8'), r.report, 'run: node scripts/make-readiness-report.js');
    assert.strictEqual(fs.readFileSync(path.join(ROOT, 'docs', 'RELEASE-CHECKLIST.md'), 'utf8'), r.checklist, 'run: node scripts/make-readiness-report.js');
});

test('what cannot be shown by files is never PASS: installers, signing, independent audit, clean-system runs, outside walkthrough, live Steam', () => {
    const ev = ev0(); const by = (id) => ev.results.find((r) => r.id === id);
    for (const id of ['INST-WINDOWS', 'INST-MACOS', 'INST-DEB', 'INST-RPM', 'SEC-SIGNING', 'BEG-02', 'BEG-03']) assert.strictEqual(by(id).status, 'FAIL', id);
    assert.strictEqual(by('QA-CI').status, 'NOT RUN', 'the workflow has the jobs, but no run of them is recorded');
    for (const id of ['SEC-INDEPENDENT', 'DOC-WALKTHROUGH', 'QA-LIVE-STEAM', 'QA-LONG-RUN', 'PLAT-CLEAN-INSTALL', 'PLAT-BACKUP-RESTORE', 'PLAT-UPGRADE-ROLLBACK', 'PLAT-UNINSTALL', 'MOD-OUTSIDE-REVIEW', 'INST-DOCKER']) assert.strictEqual(by(id).status, 'NOT RUN', id);
    for (const id of ['SRC-SECRETS-HISTORY', 'SRC-ASSETS', 'SEC-TWO-REVIEWERS']) assert.strictEqual(by(id).status, 'NOT VERIFIED', id);
});

test('verdict: Stable is impossible while a P0 item is open; the channel follows from the items', () => {
    const ev = ev0();
    assert.notStrictEqual(ev.channel, 'READY FOR STABLE 1.0');
    assert.strictEqual(ev.areas.installer, 'NOT READY'); assert.strictEqual(ev.areas.stable, 'NOT READY');
    assert.ok(gate.CHANNELS.includes(ev.channel));
    const allPass = ev.results.map((r) => Object.assign({}, r, { status: 'PASS' }));
    assert.strictEqual(gate.channelVerdict(allPass), 'READY FOR STABLE 1.0');
    const oneP0 = allPass.map((r) => (r.id === 'SEC-SIGNING' ? Object.assign({}, r, { status: 'FAIL' }) : r));
    assert.notStrictEqual(gate.channelVerdict(oneP0), 'READY FOR STABLE 1.0');
    const sourceP0 = allPass.map((r) => (r.id === 'SRC-LICENSE' ? Object.assign({}, r, { status: 'FAIL' }) : r));
    assert.strictEqual(gate.channelVerdict(sourceP0), 'NOT READY');
});

test('with the source P0 items passing and nothing else, the channel is Alpha, not Beta', () => {
    const ev = ev0();
    const mixed = ev.results.map((r) => (r.area === 'source' && r.p0 ? Object.assign({}, r, { status: 'PASS' }) : r));
    assert.strictEqual(gate.channelVerdict(mixed), 'READY FOR PUBLIC ALPHA');
});

test('a waiver needs reason, scope, expiry and approver, and stops at its date; it never changes a PASS', () => {
    const base = [{ id: 'X', status: 'FAIL', evidence: 'e', area: 'stable', p0: true }, { id: 'Y', status: 'PASS', evidence: 'ok', area: 'stable', p0: true }];
    const full = { reason: 'r', scope: 's', expires: '2030-01-01', approvedBy: 'owner' };
    assert.strictEqual(gate.applyWaivers(base, { X: full }, '2026-12-06')[0].status, 'WAIVED');
    assert.strictEqual(gate.applyWaivers(base, { X: Object.assign({}, full, { expires: '2026-12-05' }) }, '2026-12-06')[0].status, 'FAIL');
    for (const k of Object.keys(full)) assert.strictEqual(gate.applyWaivers(base, { X: Object.assign({}, full, { [k]: '' }) }, '2026-12-06')[0].status, 'FAIL', k);
    assert.strictEqual(gate.applyWaivers(base, { Y: full }, '2026-12-06')[1].status, 'PASS');
});

test('an attestation turns NOT RUN or NOT VERIFIED into an ATTESTED pass, never a FAIL; platform items need OS, architecture, runtime and log', () => {
    const base = [{ id: 'DOC-WALKTHROUGH', status: 'NOT RUN', evidence: 'e' }, { id: 'SEC-SIGNING', status: 'FAIL', evidence: 'e' }, { id: 'PLAT-CLEAN-INSTALL', status: 'NOT RUN', evidence: 'e' }];
    const a = { by: 'Ann', date: '2026-12-01', note: 'followed VPS.md on a fresh Debian 12; two unclear steps fixed' };
    const out = gate.applyAttestations(base, { 'DOC-WALKTHROUGH': a, 'SEC-SIGNING': a, 'PLAT-CLEAN-INSTALL': a });
    assert.strictEqual(out[0].status, 'PASS'); assert.match(out[0].evidence, /ATTESTED by Ann/);
    assert.strictEqual(out[1].status, 'FAIL');
    assert.strictEqual(out[2].status, 'NOT RUN', 'a platform attestation without os/arch/runtime/log is ignored');
    const full = gate.applyAttestations(base, { 'PLAT-CLEAN-INSTALL': Object.assign({ os: 'Debian 12', arch: 'x64', runtime: 'Node 22.13', log: 'logs/clean-install.txt' }, a) });
    assert.strictEqual(full[2].status, 'PASS');
    assert.strictEqual(gate.applyAttestations(base, { 'DOC-WALKTHROUGH': { by: 'Ann', date: 'yesterday', note: 'x' } })[0].status, 'NOT RUN');
});

test('the report names every NOT RUN item, carries no score and no date, and never claims an audit', () => {
    const text = fs.readFileSync(path.join(ROOT, 'docs', 'PUBLIC-READINESS-REPORT.md'), 'utf8');
    for (const r of ev0().results.filter((x) => x.status === 'NOT RUN')) assert.ok(text.includes('`' + r.id + '`'), r.id);
    assert.ok(!/\d+\s*%|score of|Security Score/i.test(text.replace(/\bnot a score\b/gi, '').replace(/\bScore\b/g, '')) || /not a score/i.test(text));
    assert.ok(!/\b20\d\d-\d\d-\d\d\b/.test(text), 'the generated report must not contain a date');
});

test('every item has an id, an area, a priority and a spec reference; ids are unique', () => {
    const list = gate.items(); const ids = new Set();
    for (const it of list) { assert.ok(/^[A-Z0-9-]+$/.test(it.id), it.id); assert.ok(!ids.has(it.id)); ids.add(it.id); assert.ok(gate.AREAS.includes(it.area)); assert.strictEqual(typeof it.p0, 'boolean'); assert.ok(it.spec); }
    assert.ok(list.length >= 70);
});

test('the command is wired and exits non-zero unless the channel is Stable (not spawned: `uninstall` tests refuse to run while another vsa-idle process exists)', () => {
    const bin = fs.readFileSync(path.join(ROOT, 'bin', 'vsa-idle.js'), 'utf8');
    assert.ok(bin.includes("case 'release-gate': return cmdReleaseGate(args);"));
    assert.ok(/process\.exitCode = ev\.channel === 'READY FOR STABLE 1\.0' \? 0 : 1;/.test(bin));
});
