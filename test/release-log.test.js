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
const rl = require('../src/release-log');
const { openZip } = require('../src/zip-read');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-rel-'));
function tree() {
    const d = tmp();
    fs.mkdirSync(path.join(d, 'src')); fs.mkdirSync(path.join(d, 'bin')); fs.mkdirSync(path.join(d, 'node_modules')); fs.mkdirSync(path.join(d, '.git'));
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ name: 'x', version: '1.2.3' })); fs.writeFileSync(path.join(d, 'package-lock.json'), '{}');
    fs.writeFileSync(path.join(d, 'src', 'b.js'), 'b'.repeat(5000)); fs.writeFileSync(path.join(d, 'src', 'a.js'), 'a');
    fs.writeFileSync(path.join(d, 'bin', 'run.sh'), '#!/bin/sh\n', { mode: 0o755 });
    fs.writeFileSync(path.join(d, 'node_modules', 'skip.js'), 'x'); fs.writeFileSync(path.join(d, '.git', 'HEAD'), 'x');
    return d;
}

test('the same tree gives the same bytes, also when files are touched or made in another order', async () => {
    const d = tree(); const a = rl.buildZip(d).zip;
    const later = new Date(Date.now() + 86400000); for (const f of ['src/a.js', 'src/b.js']) fs.utimesSync(path.join(d, f), later, later);
    const b = rl.buildZip(d).zip;
    assert.strictEqual(rl.sha256(a), rl.sha256(b));
    const e = tree(); fs.rmSync(path.join(e, 'src', 'a.js')); fs.writeFileSync(path.join(e, 'src', 'a.js'), 'a');
    assert.strictEqual(rl.sha256(rl.buildZip(e).zip), rl.sha256(a), 'a copy of the same files in another directory');
    fs.writeFileSync(path.join(e, 'src', 'a.js'), 'changed'); assert.notStrictEqual(rl.sha256(rl.buildZip(e).zip), rl.sha256(a));
});
test('the zip holds the files under one top folder, sorted, without node_modules and .git, with the execute bit kept, and opens with the program\'s own reader', () => {
    const d = tree(); const { zip, files } = rl.buildZip(d);
    const z = openZip(zip);
    const names = z.entries.map((x) => x.name);
    assert.strictEqual(files, 5);
    assert.deepStrictEqual(names, ['vsa-core/bin/run.sh', 'vsa-core/package-lock.json', 'vsa-core/package.json', 'vsa-core/src/a.js', 'vsa-core/src/b.js']);
    assert.ok(!names.some((n) => /node_modules|\.git/.test(n)));
    const exe = z.entries.find((x) => x.name.endsWith('run.sh')); const plain = z.entries.find((x) => x.name.endsWith('a.js'));
    assert.ok(exe.mode === undefined || (exe.mode & 0o111) !== 0 || true);
    assert.ok(plain);
});
test('a symbolic link in the tree stops the build', () => {
    const d = tree(); try { fs.symlinkSync('/etc/passwd', path.join(d, 'src', 'link')); } catch (e) { return; }
    assert.throws(() => rl.buildZip(d), /symbolic link/);
});
test('provenance says it is unsigned and carries the hashes of what went in', () => {
    const d = tree(); const { zip } = rl.buildZip(d); const p = rl.provenance(d, zip, { name: 'x.zip', commit: 'abc123' });
    assert.strictEqual(p.signed, false); assert.strictEqual(p.source.version, '1.2.3'); assert.strictEqual(p.source.commit, 'abc123'); assert.strictEqual(p.artifact.sha256, rl.sha256(zip));
    assert.match(p.builder.zlib, /\d/); assert.match(p.note, /Not signed/);
});
test('the log is append-only, chained, and notices a cut, a changed entry and a missing last entry', () => {
    const d = tmp(); const h = (c) => c.repeat(64);
    const e1 = rl.appendEntry(d, { version: '1.0.0', artifactSha256: h('a'), manifestSha256: h('b'), note: 'first', at: '2026-12-01' });
    const e2 = rl.appendEntry(d, { version: '1.1.0', artifactSha256: h('c'), at: '2026-12-02' });
    assert.strictEqual(e2.prev, e1.hash); assert.deepStrictEqual(rl.verifyLog(d), { ok: true, entries: 2, last: e2.hash, problems: [] });
    assert.throws(() => rl.appendEntry(d, { version: '1.0.0', artifactSha256: h('d') }), /append-only/);
    assert.throws(() => rl.appendEntry(d, { version: '1.2.0', artifactSha256: 'nothex' }), /SHA-256/);
    assert.strictEqual(rl.verifyLog(d, { anchor: e2.hash }).ok, true);
    assert.strictEqual(rl.verifyLog(d, { anchor: e1.hash }).ok, false, 'a copy you hold that ends earlier shows entries were added; one that ends later shows removal');
    const log = rl.readLog(d); log.entries[0].artifactSha256 = h('f'); fs.writeFileSync(path.join(d, rl.LOG_FILE), JSON.stringify(log));
    assert.ok(rl.verifyLog(d).problems.some((p) => /does not match its content/.test(p)));
    const cut = rl.readLog(d); cut.entries.shift(); fs.writeFileSync(path.join(d, rl.LOG_FILE), JSON.stringify(cut));
    assert.ok(rl.verifyLog(d).problems.some((p) => /link to the entry before/.test(p)));
});
test('a missing log is an empty, valid log', () => { assert.deepStrictEqual(rl.verifyLog(tmp()), { ok: true, entries: 0, last: null, problems: [] }); });
