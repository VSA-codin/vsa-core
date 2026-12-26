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
const { evaluate, advisoriesOf, checkAllowlist, MAX_ALLOW_DAYS } = require('../scripts/audit-gate');

const adv = (ghsa, name, severity) => ({ source: 1, name, severity, title: name + ' problem', url: 'https://github.com/advisories/' + ghsa });
const report = (...vias) => ({ vulnerabilities: { pkg: { name: 'pkg', via: vias.concat(['other-package-name']) } } });
const entry = (id, over = {}) => Object.assign({ id, reason: 'x'.repeat(50), reviewedBy: 'me', reviewed: '2026-11-01', expires: '2027-01-15' }, over);
const NOW = Date.parse('2026-12-01');

test('a high advisory without an approval blocks; with a live approval it passes; moderate never blocks', () => {
    const r = report(adv('GHSA-aaaa-bbbb-cccc', 'foo', 'high'), adv('GHSA-dddd-eeee-ffff', 'bar', 'moderate'));
    assert.strictEqual(evaluate(r, { allow: [] }, NOW).ok, false);
    const ok = evaluate(r, { allow: [entry('GHSA-aaaa-bbbb-cccc')] }, NOW);
    assert.strictEqual(ok.ok, true);
    assert.strictEqual(ok.accepted.length, 1);
    assert.strictEqual(ok.info.length, 1);
    assert.strictEqual(evaluate(report(adv('GHSA-dddd-eeee-ffff', 'bar', 'moderate')), { allow: [] }, NOW).ok, true);
});

test('critical blocks too, and an expired approval blocks again', () => {
    assert.strictEqual(evaluate(report(adv('GHSA-1111-2222-3333', 'x', 'critical')), { allow: [] }, NOW).ok, false);
    const expired = evaluate(report(adv('GHSA-aaaa-bbbb-cccc', 'foo', 'high')), { allow: [entry('GHSA-aaaa-bbbb-cccc')] }, Date.parse('2027-02-01'));
    assert.strictEqual(expired.ok, false);
    assert.strictEqual(expired.expired.length, 1);
});

test('approvals must be reviewed, reasoned, dated and short-lived; ids are case-insensitive', () => {
    assert.throws(() => checkAllowlist({ allow: [entry('nope')] }, NOW), /GHSA id/);
    assert.throws(() => checkAllowlist({ allow: [entry('GHSA-aaaa-bbbb-cccc', { reason: 'short' })] }, NOW), /reason/);
    assert.throws(() => checkAllowlist({ allow: [entry('GHSA-aaaa-bbbb-cccc', { reviewedBy: '' })] }, NOW), /reviewedBy/);
    assert.throws(() => checkAllowlist({ allow: [entry('GHSA-aaaa-bbbb-cccc', { expires: '2030-01-01' })] }, NOW), new RegExp(String(MAX_ALLOW_DAYS)));
    assert.throws(() => checkAllowlist({ allow: [entry('GHSA-aaaa-bbbb-cccc', { expires: 'soon' })] }, NOW), /dates/);
    assert.strictEqual(evaluate(report(adv('ghsa-aaaa-bbbb-cccc', 'foo', 'high')), { allow: [entry('GHSA-AAAA-BBBB-CCCC')] }, NOW).ok, true);
});

test('an unreadable report is an error, never a pass; a leftover approval is reported', () => {
    assert.throws(() => advisoriesOf({}), /not an npm audit report/);
    assert.throws(() => advisoriesOf(null), /not an npm audit report/);
    const r = evaluate({ vulnerabilities: {} }, { allow: [entry('GHSA-aaaa-bbbb-cccc')] }, NOW);
    assert.deepStrictEqual(r.unused, ['GHSA-AAAA-BBBB-CCCC']);
});

test('the shipped allowlist is valid, and the CI runs the gate instead of ignoring the audit', () => {
    const root = path.join(__dirname, '..');
    const list = JSON.parse(fs.readFileSync(path.join(root, 'audit-allowlist.json'), 'utf8'));
    assert.doesNotThrow(() => checkAllowlist(list, Date.now() < Date.parse('2027-03-01') ? Date.now() : Date.parse('2026-12-01')));
    const ci = fs.readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
    assert.ok(/node scripts\/audit-gate\.js/.test(ci));
    assert.ok(!/npm audit[^\n]*\|\|\s*true/.test(ci), 'the audit result must not be ignored');
});
