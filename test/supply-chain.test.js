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
const sc = require('../src/supply-chain');
const vw = require('../src/vuln-watch');
const mc = require('../src/module-conflicts');

const ROOT = path.join(__dirname, '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-sc-'));
const lockDir = (packages, root = {}) => { const d = tmp(); fs.writeFileSync(path.join(d, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: Object.assign({ '': Object.assign({ name: 't', version: '1.0.0', license: 'MIT' }, root) }, packages) })); return d; };

test('the real lock gives an SBOM with one component per package, hashes in hex, and the same bytes every time', () => {
    const a = sc.sbom(ROOT); const b = sc.sbom(ROOT);
    assert.strictEqual(JSON.stringify(a), JSON.stringify(b));
    assert.strictEqual(a.bomFormat, 'CycloneDX'); assert.strictEqual(a.specVersion, '1.5'); assert.match(a.serialNumber, /^urn:uuid:[0-9a-f-]{36}$/);
    const g = sc.readLock(ROOT).components.filter((c) => !c.workspace);
    assert.strictEqual(a.components.length, g.length);
    assert.ok(a.components.every((c) => /^pkg:npm\//.test(c.purl) && (!c.hashes || /^[0-9a-f]+$/.test(c.hashes[0].content))));
    assert.ok(!('timestamp' in a.metadata), 'no timestamp unless asked');
    assert.ok('timestamp' in sc.sbom(ROOT, { timestamp: '2026-12-02T00:00:00Z' }).metadata);
});
test('scoped names become %40 in purl and dependencies point at components', () => {
    const d = lockDir({ 'node_modules/@s/a': { version: '1.0.0', resolved: 'https://registry.npmjs.org/@s/a/-/a-1.0.0.tgz', integrity: 'sha512-AAAA', license: 'MIT', dependencies: { b: '1' } }, 'node_modules/b': { version: '2.0.0', resolved: 'https://registry.npmjs.org/b/-/b-2.0.0.tgz', license: 'ISC' } });
    const s = sc.sbom(d);
    assert.ok(s.components.some((c) => c.purl === 'pkg:npm/%40s/a@1.0.0'));
    assert.deepStrictEqual(s.dependencies.find((x) => x.ref === 'pkg:npm/%40s/a@1.0.0').dependsOn, ['pkg:npm/b@2.0.0']);
});
test('license verdicts follow SPDX expressions and never guess', () => {
    const c = sc.classify;
    assert.strictEqual(c('MIT'), 'allowed'); assert.strictEqual(c('(MIT OR GPL-3.0)'), 'allowed'); assert.strictEqual(c('MIT AND GPL-3.0'), 'blocked');
    assert.strictEqual(c('GPL-3.0-only'), 'blocked'); assert.strictEqual(c('AGPL-3.0'), 'blocked'); assert.strictEqual(c('MPL-2.0'), 'review');
    assert.strictEqual(c('BSD-like'), 'unknown'); assert.strictEqual(c(null), 'unknown'); assert.strictEqual(c('UNLICENSED'), 'blocked'); assert.strictEqual(c('(MIT AND Foo)'), 'unknown');
});
test('license report lists everything that is not clearly allowed (the real lock has components with no declared license)', () => {
    const r = sc.licenseReport(ROOT);
    assert.strictEqual(r.allowed + r.review + r.blocked + r.unknown, r.total);
    assert.strictEqual(r.blocked, 0, JSON.stringify(r.attention));
    assert.strictEqual(r.attention.length, r.review + r.blocked + r.unknown);
    const d = lockDir({ 'node_modules/x': { version: '1.0.0', resolved: 'https://registry.npmjs.org/x/-/x-1.0.0.tgz', license: 'GPL-3.0' } });
    assert.strictEqual(sc.licenseReport(d).blocked, 1);
});
test('impact lists who depends on a component, through the chain', () => {
    const d = lockDir({ 'node_modules/a': { version: '1.0.0', resolved: 'https://r/a.tgz', dependencies: { b: '1' } }, 'node_modules/b': { version: '1.0.0', resolved: 'https://r/b.tgz', dependencies: { c: '1' } }, 'node_modules/c': { version: '1.0.0', resolved: 'https://r/c.tgz' } });
    const r = sc.impactOf(sc.readLock(d).components, 'c');
    assert.deepStrictEqual(r.directDependents, ['b']); assert.deepStrictEqual(r.affected, ['a', 'b']);
    assert.strictEqual(sc.impactOf(sc.readLock(d).components, 'zzz').present, false);
});
test('notices name every runtime component; a broken lock is refused', () => {
    const n = sc.notices(ROOT, { includeText: false });
    assert.match(n, /THIRD-PARTY NOTICES for vsa-core/); assert.match(n, /== protobufjs /);
    const d = tmp(); fs.writeFileSync(path.join(d, 'package-lock.json'), '{"lockfileVersion":1}');
    assert.throws(() => sc.readLock(d), /packages/);
});

// ---------- vulnerability watch ----------
const adv = (events, extra = {}) => Object.assign({ id: 'GHSA-test-0001', aliases: ['CVE-2026-0001'], summary: 'test advisory', affected: [{ package: { ecosystem: 'npm', name: 'lib' }, ranges: [{ type: 'SEMVER', events }] }] }, extra);
test('range matching: introduced / fixed / last_affected / prerelease', () => {
    const r = vw.inRange;
    assert.strictEqual(r('1.2.0', [{ introduced: '0' }, { fixed: '1.2.3' }]), true);
    assert.strictEqual(r('1.2.3', [{ introduced: '0' }, { fixed: '1.2.3' }]), false);
    assert.strictEqual(r('0.9.0', [{ introduced: '1.0.0' }, { fixed: '2.0.0' }]), false);
    assert.strictEqual(r('1.5.0', [{ introduced: '1.0.0' }, { last_affected: '1.5.0' }]), true);
    assert.strictEqual(r('1.5.1', [{ introduced: '1.0.0' }, { last_affected: '1.5.0' }]), false);
    assert.strictEqual(r('2.0.0-rc.1', [{ introduced: '0' }, { fixed: '2.0.0' }]), true);
    assert.strictEqual(r('weird', [{ introduced: '0' }]), null);
});
test('check finds affected versions, says what fixes them, reports unreadable versions as unknown, and the age of the data', () => {
    const db = { generatedAt: '2026-11-01T00:00:00Z', advisories: [adv([{ introduced: '0' }, { fixed: '2.0.0' }]), adv([{ introduced: '0' }, { fixed: '9.9.9' }], { id: 'GHSA-other' })] };
    const comps = [{ name: 'lib', version: '1.0.0' }, { name: 'lib2', version: '1.0.0' }, { name: 'ws', version: '1.0.0', workspace: true }];
    const r = vw.check(comps, db, () => new Date('2026-12-02T00:00:00Z'));
    assert.strictEqual(r.ran, true); assert.strictEqual(r.findings.length, 2); assert.deepStrictEqual(r.findings[0].fixedIn, ['2.0.0']);
    assert.strictEqual(r.db.ageDays, 31); assert.strictEqual(r.db.stale, true); assert.strictEqual(r.checked, 2);
    const odd = vw.check([{ name: 'lib', version: 'not-a-version' }], db);
    assert.strictEqual(odd.findings.length, 0); assert.strictEqual(odd.unknown.length, 2);
    const nonNpm = vw.check([{ name: 'lib', version: '1.0.0' }], { generatedAt: '2026-12-01T00:00:00Z', advisories: [adv([{ introduced: '0' }], { affected: [{ package: { ecosystem: 'PyPI', name: 'lib' }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }] }] }] })] });
    assert.strictEqual(nonNpm.findings.length, 0);
});
test('no advisory file means NOT RUN, never an empty clean result', () => {
    const r = vw.check([{ name: 'lib', version: '1.0.0' }], null);
    assert.strictEqual(r.ran, false); assert.match(r.reason, /nothing was checked/);
    assert.strictEqual(vw.readDb(tmp()), null);
});
test('import validates the file, keeps it with the import time, and refuses junk', () => {
    const dir = tmp(); const f = path.join(tmp(), 'osv.json');
    fs.writeFileSync(f, JSON.stringify({ generatedAt: '2026-12-01T00:00:00Z', source: 'a file the owner made', advisories: [adv([{ introduced: '0' }])] }));
    assert.deepStrictEqual(vw.importFile(dir, f, () => new Date('2026-12-02T00:00:00Z')), { advisories: 1, generatedAt: '2026-12-01T00:00:00Z' });
    assert.strictEqual(vw.readDb(dir).advisories.length, 1);
    assert.strictEqual(fs.statSync(path.join(dir, vw.FILE)).mode & 0o077, 0);
    fs.writeFileSync(f, '{"advisories":[]}'); assert.throws(() => vw.importFile(dir, f), /generatedAt/);
    fs.writeFileSync(f, 'not json'); assert.throws(() => vw.importFile(dir, f), /not valid JSON/);
    fs.writeFileSync(f, JSON.stringify({ generatedAt: '2026-12-01T00:00:00Z', advisories: [{ nope: 1 }] })); assert.throws(() => vw.importFile(dir, f), /no id/);
    assert.strictEqual(vw.readDb(dir).advisories.length, 1, 'a refused import leaves the old file');
});

// ---------- module conflicts ----------
const man = (id, extra) => Object.assign({ id, needs: [], sandbox: { read: [], write: [], data: true } }, extra);
test('the shipped modules have no blocking conflict', () => {
    const dir = path.join(ROOT, 'modules');
    const ms = fs.readdirSync(dir).filter((n) => fs.existsSync(path.join(dir, n, 'module.json'))).map((n) => JSON.parse(fs.readFileSync(path.join(dir, n, 'module.json'), 'utf8')));
    assert.ok(ms.length >= 8);
    assert.deepStrictEqual(mc.detect(ms, { builtin: () => true }).filter((f) => f.level === 'block'), []);
});
test('conflicts: same id, same write path, a forbidden need, a port, competing sessions, shared network, reading another module', () => {
    const r = mc.detect([man('a', { needs: ['sessions', 'network'], sandbox: { read: ['../b'], write: ['/x/shared'], data: true } }), man('b', { needs: ['sessions', 'network', 'tokens'], sandbox: { write: ['/x/shared/'] }, port: 8080 }), man('a'), man('c', { needs: ['twofa', 'bogus'] })]);
    const codes = r.map((f) => f.code);
    for (const c of ['duplicate-id', 'shared-write-path', 'needs-against-policy', 'port-in-manifest', 'competing-sessions', 'shared-network-budget', 'reads-another-module']) assert.ok(codes.includes(c), c);
    assert.strictEqual(r.filter((f) => f.code === 'needs-against-policy').length, 3);
    assert.strictEqual(r[0].level, 'block'); assert.strictEqual(r[r.length - 1].level, 'info');
    assert.strictEqual(mc.detect([man('c', { needs: ['twofa'] })], { builtin: (id) => id === 'c' }).length, 0);
    assert.deepStrictEqual(mc.detect([]), []);
});
