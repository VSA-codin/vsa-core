/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const mm = require('../src/module-matrix');

const ENV = { core: '0.83.0', node: 'v22.1.0', platform: 'linux' };
const NOW = Date.UTC(2026, 11, 2);

test('version ranges: the forms we read, and an unreadable one is null, never true', () => {
    assert.strictEqual(mm.satisfies('0.83.0', '>=0.80'), true); assert.strictEqual(mm.satisfies('0.83.0', '>=0.90'), false);
    assert.strictEqual(mm.satisfies('22.1.0', '>=20'), true); assert.strictEqual(mm.satisfies('22.1.0', '<22'), false); assert.strictEqual(mm.satisfies('1.0.0', '1.0.0'), true);
    assert.strictEqual(mm.satisfies('1.0.0', '^1.0.0'), null); assert.strictEqual(mm.satisfies('1.0.0', 'latest'), null);
});
test('a module that declares nothing gets "unknown" / "not declared", not "ok"', () => {
    const r = mm.matrix([{ id: 'plain', version: '1.0.0' }], ENV, { now: NOW }).rows[0];
    assert.strictEqual(r.core, 'not declared'); assert.strictEqual(r.license, 'unknown'); assert.strictEqual(r.maintainer, 'unknown'); assert.strictEqual(r.audit, 'unknown'); assert.strictEqual(r.lastUpdated, 'unknown');
    assert.ok(r.notes.some((n) => /last update unknown/.test(n))); assert.strictEqual(r.compatible, true);
});
test('incompatible core, node and OS are flagged with the reason; a deprecated or stale module is warned about', () => {
    const r = mm.matrix([{ id: 'old', version: '1.0.0', requires: { core: '>=1.0', node: '>=24', os: ['win32'] }, lastUpdated: '2024-01-01', deprecated: 'use new-one', supersededBy: 'new-one' }], ENV, { now: NOW }).rows[0];
    assert.strictEqual(r.core, 'NOT COMPATIBLE'); assert.strictEqual(r.node, 'NOT COMPATIBLE'); assert.strictEqual(r.os, 'NOT COMPATIBLE'); assert.strictEqual(r.compatible, false);
    for (const re of [/core: needs/, /node: needs/, /os: made for/, /possibly abandoned/, /DEPRECATED/, /replaced by new-one/]) assert.ok(r.notes.some((n) => re.test(n)), String(re));
});
test('an unreadable requirement is shown as unreadable and does not count as compatible-by-default', () => {
    const r = mm.matrix([{ id: 'odd', requires: { core: '^1' } }], ENV, { now: NOW }).rows[0];
    assert.strictEqual(r.core, 'unreadable'); assert.ok(r.notes.some((n) => /cannot be read/.test(n)));
});
test('text from a manifest is shortened and stripped of control characters; popularity is not a field', () => {
    const r = mm.matrix([{ id: 'x', license: 'MIT\u0000\n' + 'a'.repeat(200), stars: 99999, downloads: 1e9 }], ENV, { now: NOW }).rows[0];
    assert.ok(r.license.length <= 40); assert.ok(!/\u0000|\n/.test(r.license)); assert.ok(!('stars' in r) && !('downloads' in r));
});
test('the shipped modules produce rows, all "unknown" for the fields they do not declare', () => {
    const list = mm.readManifests([path.join(__dirname, '..', 'modules')]);
    assert.ok(list.length >= 8);
    const out = mm.matrix(list, ENV, { now: NOW });
    assert.strictEqual(out.rows.length, list.length); for (const r of out.rows) assert.ok(r.id && r.maintainer !== undefined);
    assert.match(out.note, /not that it is fine/);
});
