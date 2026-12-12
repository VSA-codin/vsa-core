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
const sc = require('../src/scorecard');
const ev = require('../src/evidence');

const ROOT = path.join(__dirname, '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-score-'));

test('the scorecard lists the seven areas of the spec, every test file exists, and each area says what it does not cover', () => {
    const l = sc.load(ROOT);
    assert.deepStrictEqual(l.problems, []);
    assert.deepStrictEqual(l.categories.map((c) => c.id), ['integrity', 'backup-restore', 'privacy', 'compatibility', 'dependencies', 'modules', 'updates']);
    for (const c of l.categories) assert.ok(c.notCovered.length > 20, c.id);
});
test('there is no total: rows only, each with its own source and verdict', () => {
    const dir = tmp();
    const r = sc.report(ROOT, dir, '9.9.9');
    assert.strictEqual(r.rows.length, 7);
    assert.ok(r.rows.every((x) => ['RUN HERE', 'RELEASE', 'NOT RUN'].includes(x.source)));
    assert.ok(!('total' in r) && !('percent' in r) && !('score' in r));
    assert.ok(r.rows.every((x) => x.source === 'NOT RUN'), 'no result for an unknown version: NOT RUN, not borrowed from the release file');
});
test('a result of one area is shown for that area only and goes STALE with a new version', () => {
    const dir = tmp();
    ev.saveResult(dir, { id: 'scorecard:privacy', version: '1.0.0', at: '2026-12-01T00:00:00Z', node: 'v22', platform: 'linux/x64', pass: 40, fail: 0, files: ['a.test.js'] });
    const a = sc.report(ROOT, dir, '1.0.0').rows;
    assert.strictEqual(a.find((x) => x.id === 'privacy').verdict, 'PASS'); assert.strictEqual(a.find((x) => x.id === 'modules').verdict, 'NOT RUN');
    assert.strictEqual(sc.report(ROOT, dir, '1.1.0').rows.find((x) => x.id === 'privacy').verdict, 'STALE');
    ev.saveResult(dir, { id: 'scorecard:privacy', version: '1.0.0', at: 'x', node: 'v22', platform: 'x', pass: 3, fail: 1, files: [] });
    assert.strictEqual(sc.report(ROOT, dir, '1.0.0').rows.find((x) => x.id === 'privacy').verdict, 'FAIL');
});
test('an unknown area is refused', async () => { await assert.rejects(sc.run(ROOT, tmp(), 'nope', '1.0.0'), /No such area/); });
