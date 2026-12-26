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
const cf = require('../src/conformance');
const ev = require('../src/evidence');
const ROOT = path.join(__dirname, '..');

test('the seven contracts of the spec exist, their test files exist, and each says what it does not cover', () => {
    const l = cf.load(ROOT);
    assert.deepStrictEqual(l.problems, []);
    assert.strictEqual(l.contracts.length, 7);
    assert.ok(l.contracts.every((c) => c.notCovered.length > 20));
});
test('the update contract states that no release signature is verified (no overclaim)', () => {
    const c = cf.load(ROOT).contracts.find((x) => x.id === 'update-rejects-rollback');
    assert.match(c.notCovered, /does NOT verify a cryptographic release signature/);
});
test('report: tool version, environment, per contract PASS / FAIL / NOT RUN, and a not-a-certificate note', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-conf-'));
    ev.saveResult(dir, { id: 'contract:backup-rejects-hostile', version: '2.0.0', at: '2026-12-02T00:00:00Z', node: 'v22', platform: 'linux/x64', pass: 20, fail: 0, files: ['backup-v2.test.js'] });
    const r = cf.report(ROOT, dir, '2.0.0');
    assert.strictEqual(r.tool.version, '2.0.0'); assert.ok(r.environment.node && r.environment.platform);
    assert.strictEqual(r.rows.find((x) => x.id === 'backup-rejects-hostile').verdict, 'PASS');
    assert.strictEqual(r.rows.find((x) => x.id === 'vault-no-disclosure').verdict, 'NOT RUN');
    assert.match(r.note, /Not a security certificate/);
    assert.strictEqual(cf.report(ROOT, dir, '3.0.0').rows.find((x) => x.id === 'backup-rejects-hostile').verdict, 'STALE');
});
test('an unknown contract is refused', async () => { await assert.rejects(cf.run(ROOT, fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-conf-')), 'nope', '1.0.0'), /No such contract/); });
