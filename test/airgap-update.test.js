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
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { openZip, ZipError } = require('../src/zip-read');
const air = require('../src/airgap-update');
const integrity = require('../src/integrity');
const { createJournal } = require('../src/journal');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-air-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
let n = 0;
const fresh = (name) => { const d = path.join(root, name + (++n)); fs.mkdirSync(d, { recursive: true }); return d; };

// ---- a minimal zip writer, only for the tests ----
function makeZip(entries) {
    const locals = []; const central = []; let off = 0;
    for (const e of entries) {
        const name = Buffer.from(e.name);
        const raw = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data || '');
        const method = e.method === undefined ? 8 : e.method;
        const body = method === 8 ? zlib.deflateRawSync(raw) : raw;
        const crc = e.crc === undefined ? zlib.crc32(raw) >>> 0 : e.crc;
        const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(e.flags || 0, 6); lh.writeUInt16LE(method, 8);
        lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26);
        const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE((3 << 8) | 20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(e.flags || 0, 8); ch.writeUInt16LE(method, 10);
        ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(name.length, 28);
        ch.writeUInt32LE(((e.mode === undefined ? 0o100644 : e.mode) << 16) >>> 0, 38); ch.writeUInt32LE(off, 42);
        locals.push(lh, name, body); central.push(ch, name);
        off += 30 + name.length + body.length;
    }
    const cd = Buffer.concat(central);
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
    return Buffer.concat([...locals, cd, end]);
}

// A tiny "program": package.json, bin/vsa-idle.js, a source file, and its manifest.
function tree(dir, version, extra = {}) {
    const files = Object.assign({ 'package.json': JSON.stringify({ name: 'vsa-core', version, dependencies: extra.deps || {} }), 'bin/vsa-idle.js': '#!/usr/bin/env node\n\'use strict\';\nmodule.exports = 1;\n', 'src/a.js': '\'use strict\';\nmodule.exports = ' + (extra.a || 1) + ';\n' }, extra.files || {});
    for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); }
    fs.writeFileSync(path.join(dir, integrity.MANIFEST), JSON.stringify(integrity.buildManifest(dir)));
    return dir;
}
function releaseEntries(dir, { tamper = null } = {}) {
    const out = [];
    for (const f of [...integrity.listFiles(dir), integrity.MANIFEST]) {
        let data = fs.readFileSync(path.join(dir, f));
        if (tamper && tamper[f] !== undefined) data = Buffer.from(tamper[f]);
        out.push({ name: 'vsa-core/' + f, data });
    }
    return out;
}
function setup(installedVersion = '1.0.0', releaseVersion = '1.1.0', extra = {}) {
    const app = tree(fresh('app'), installedVersion);
    const rel = tree(fresh('rel'), releaseVersion, extra);
    const dataDir = fresh('data');
    const zipFile = path.join(fresh('zip'), 'vsa-core.zip');
    return { app, rel, dataDir, zipFile, write: (entries) => { fs.writeFileSync(zipFile, makeZip(entries)); return zipFile; } };
}
const status = (r, id) => (r.checks.find((c) => c.id === id) || {}).status;
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

test('a good newer release: unpinned without a reference checksum, ready with the right one, and nothing is installed or left behind', () => {
    const s = setup(); const f = s.write(releaseEntries(s.rel));
    const j = createJournal({ dir: s.dataDir });
    const a = air.inspect({ file: f, appRoot: s.app, dataDir: s.dataDir, journal: j });
    assert.strictEqual(a.verdict, 'unpinned');
    assert.strictEqual(status(a, 'sha256'), 'unverified');
    assert.strictEqual(a.from, '1.0.0'); assert.strictEqual(a.to, '1.1.0'); assert.strictEqual(a.relation, 'newer');
    for (const id of ['zip', 'manifest', 'version', 'compile']) assert.strictEqual(status(a, id), 'pass', id);
    assert.strictEqual(status(a, 'run'), 'not-run');
    assert.strictEqual(a.changes.changed >= 1, true);
    const b = air.inspect({ file: f, appRoot: s.app, dataDir: s.dataDir, expectedSha256: sha(f).toUpperCase().toLowerCase() });
    assert.strictEqual(b.verdict, 'ready');
    assert.ok(b.command.startsWith('VSA_EXPECT_SHA256=' + sha(f) + ' bash '));
    assert.deepStrictEqual(fs.readdirSync(path.join(s.dataDir, 'update-staging')), [], 'staging folder removed');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(s.app, 'package.json'))).version, '1.0.0', 'installed copy untouched');
    assert.strictEqual(j.all().filter((t) => t.op === 'update-check').every((t) => t.state === 'committed'), true);
    assert.ok(air.format(a).includes('NOT proven'));
});

test('a wrong reference checksum refuses before the zip is even opened', () => {
    const s = setup(); const f = s.write(releaseEntries(s.rel));
    const r = air.inspect({ file: f, appRoot: s.app, dataDir: s.dataDir, expectedSha256: 'a'.repeat(64) });
    assert.strictEqual(r.verdict, 'refused'); assert.strictEqual(status(r, 'sha256'), 'fail'); assert.strictEqual(r.command, null);
    assert.ok(!fs.existsSync(path.join(s.dataDir, 'update-staging')), 'nothing unpacked');
    assert.strictEqual(air.inspect({ file: f, appRoot: s.app, dataDir: s.dataDir, expectedSha256: 'xyz' }).verdict, 'refused');
    assert.strictEqual(air.inspect({ file: path.join(s.dataDir, 'nope.zip'), appRoot: s.app, dataDir: s.dataDir }).verdict, 'refused');
});

test('a file changed after the manifest was made, a manifest of another version, and a missing manifest are refused', () => {
    const s = setup();
    let r = air.inspect({ file: s.write(releaseEntries(s.rel, { tamper: { 'src/a.js': '\'use strict\';\nmodule.exports = 666;\n' } })), appRoot: s.app, dataDir: s.dataDir });
    assert.strictEqual(r.verdict, 'refused'); assert.strictEqual(status(r, 'manifest'), 'fail'); assert.ok(r.checks.find((c) => c.id === 'manifest').detail.includes('src/a.js'));
    r = air.inspect({ file: s.write(releaseEntries(s.rel).filter((e) => !e.name.endsWith(integrity.MANIFEST))), appRoot: s.app, dataDir: s.dataDir });
    assert.strictEqual(status(r, 'layout'), 'fail');
    const m = JSON.parse(fs.readFileSync(path.join(s.rel, integrity.MANIFEST))); m.version = '9.9.9';
    r = air.inspect({ file: s.write(releaseEntries(s.rel, { tamper: { [integrity.MANIFEST]: JSON.stringify(m) } })), appRoot: s.app, dataDir: s.dataDir });
    assert.strictEqual(status(r, 'manifest'), 'fail');
    r = air.inspect({ file: s.write(releaseEntries(s.rel).map((e) => ({ ...e, name: e.name.replace('vsa-core/', 'other/') }))), appRoot: s.app, dataDir: s.dataDir });
    assert.strictEqual(status(r, 'layout'), 'fail');
});

test('the zip reader refuses paths that leave the folder, links, encryption, odd methods, duplicates, bad checksums and zip bombs', () => {
    const ok = { name: 'vsa-core/a.txt', data: 'x' };
    const refuse = (entries, text) => assert.throws(() => openZip(makeZip(entries)), (e) => e instanceof ZipError && e.message.includes(text), text);
    refuse([{ name: 'vsa-core/../evil.js', data: 'x' }], 'leaves its folder');
    refuse([{ name: '/etc/cron.d/x', data: 'x' }], 'absolute');
    refuse([{ name: 'C:/x', data: 'x' }], 'absolute');
    refuse([{ name: 'vsa-core\\x', data: 'x' }], 'not plain');
    refuse([{ name: 'vsa-core/l', data: 'a/b', mode: 0o120777 }], 'symbolic link');
    refuse([{ name: 'vsa-core/p', data: 'x', mode: 0o010644 }], 'special file');
    refuse([ok, { name: 'VSA-CORE/A.TXT', data: 'y' }], 'twice');
    refuse([{ ...ok, flags: 1 }], 'encrypted');
    refuse([{ name: 'vsa-core/a.txt', data: 'x', method: 9 }], 'method');
    assert.throws(() => openZip(makeZip([{ ...ok, crc: 12345 }])).read('vsa-core/a.txt'), (e) => e instanceof ZipError && e.message.includes('checksum'));
    refuse([{ name: 'vsa-core/zero', data: Buffer.alloc(8 * 1024 * 1024) }], 'zip bomb');
    assert.throws(() => openZip(Buffer.from('not a zip at all, really not')), ZipError);
    assert.throws(() => openZip(Buffer.alloc(10)), ZipError);
    const z = openZip(makeZip([ok, { name: 'vsa-core/d/', data: '' }]));
    assert.strictEqual(z.read('vsa-core/a.txt').toString(), 'x');
    assert.deepStrictEqual(z.names(), ['vsa-core/a.txt']);
});

test('a hostile zip never writes outside the staging folder and the check says so', () => {
    const s = setup(); const evil = path.join(s.dataDir, 'escaped.txt');
    const r = air.inspect({ file: s.write([...releaseEntries(s.rel), { name: 'vsa-core/../../escaped.txt', data: 'x' }]), appRoot: s.app, dataDir: s.dataDir });
    assert.strictEqual(r.verdict, 'refused'); assert.strictEqual(status(r, 'zip'), 'fail');
    assert.ok(!fs.existsSync(evil));
    assert.ok(!fs.existsSync(path.join(s.dataDir, 'update-staging')) || fs.readdirSync(path.join(s.dataDir, 'update-staging')).length === 0);
});

test('version rules: same and older are refused, an older one only passes with --allow-downgrade, bad version text is refused', () => {
    let s = setup('1.0.0', '1.0.0');
    let r = air.inspect({ file: s.write(releaseEntries(s.rel)), appRoot: s.app, dataDir: s.dataDir });
    assert.strictEqual(r.verdict, 'refused'); assert.ok(status(r, 'version') === 'fail' && r.checks.find((c) => c.id === 'version').detail.includes('already installed') || r.checks.find((c) => c.id === 'version').detail.includes('Same version'));
    s = setup('1.2.0', '1.1.0');
    const f = s.write(releaseEntries(s.rel));
    assert.strictEqual(air.inspect({ file: f, appRoot: s.app, dataDir: s.dataDir }).verdict, 'refused');
    r = air.inspect({ file: f, appRoot: s.app, dataDir: s.dataDir, allowDowngrade: true });
    assert.strictEqual(status(r, 'version'), 'unverified'); assert.notStrictEqual(r.verdict, 'refused');
    s = setup('1.0.0', '1.1.0-beta');
    assert.strictEqual(status(air.inspect({ file: s.write(releaseEntries(s.rel)), appRoot: s.app, dataDir: s.dataDir }), 'version'), 'fail');
    assert.strictEqual(air.compareVersions('0.9.0', '0.10.0'), -1);
    assert.strictEqual(air.compareVersions('1.0.0', '1.0'), null);
});

test('a source file that does not compile is refused, and the code of the release is never executed', () => {
    const marker = path.join(root, 'ran.txt');
    const s = setup('1.0.0', '1.1.0', { files: { 'src/boom.js': '\'use strict\';\nrequire("fs").writeFileSync(' + JSON.stringify(marker) + ', "x");\n' } });
    let r = air.inspect({ file: s.write(releaseEntries(s.rel)), appRoot: s.app, dataDir: s.dataDir });
    assert.strictEqual(status(r, 'compile'), 'pass');
    assert.ok(!fs.existsSync(marker), 'compiled, not run');
    const s2 = setup('1.0.0', '1.1.0', { files: { 'src/broken.js': 'function (' } });
    r = air.inspect({ file: s2.write(releaseEntries(s2.rel)), appRoot: s2.app, dataDir: s2.dataDir });
    assert.strictEqual(r.verdict, 'refused'); assert.ok(r.checks.find((c) => c.id === 'compile').detail.includes('src/broken.js'));
});

test('the report lists changes, modules and dependencies; a changed dependency and a new module are visible', () => {
    const s = setup('1.0.0', '1.1.0', { deps: { left: '^1.0.0' }, files: { 'modules/farm/index.js': '\'use strict\';\n' } });
    const r = air.inspect({ file: s.write(releaseEntries(s.rel)), appRoot: s.app, dataDir: s.dataDir });
    assert.deepStrictEqual(r.dependencies.added, ['left@^1.0.0']);
    assert.deepStrictEqual(r.changes.modules.added, ['farm']);
    assert.ok(r.changes.byComponent.modules >= 1);
    assert.strictEqual(status(r, 'dependencies'), 'unverified');
    assert.strictEqual(r.migration.releaseFormat, null); assert.strictEqual(status(r, 'migration'), 'unverified');
    const text = air.format(r);
    assert.ok(text.includes('Modules: new [farm]') && text.includes('Dependencies: new [left@^1.0.0]'));
});

test('the data format of the release is compared with the data folder: same passes, newer is announced, older is refused', () => {
    const fmt = (v) => ({ files: { 'package.json': JSON.stringify({ name: 'vsa-core', version: '1.1.0', vsaDataFormat: v }) } });
    const run = (releaseFormat, dataFormat, opts = {}) => {
        const s = setup('1.0.0', '1.1.0', fmt(releaseFormat));
        if (dataFormat) fs.writeFileSync(path.join(s.dataDir, 'data-format.json'), JSON.stringify({ format: dataFormat }));
        return air.inspect({ file: s.write(releaseEntries(s.rel)), appRoot: s.app, dataDir: s.dataDir, ...opts });
    };
    assert.strictEqual(status(run(1, null), 'migration'), 'pass');
    let r = run(3, 1);
    assert.strictEqual(status(r, 'migration'), 'unverified'); assert.ok(r.checks.find((c) => c.id === 'migration').detail.includes('2 migration(s)')); assert.notStrictEqual(r.verdict, 'refused');
    r = run(1, 2);
    assert.strictEqual(r.verdict, 'refused'); assert.strictEqual(status(r, 'migration'), 'fail');
});

test('a check that was cut off leaves a staging folder and the journal removes it, and only a folder that looks like ours', () => {
    const dataDir = fresh('data'); const stage = path.join(dataDir, 'update-staging', 'upd-0123456789');
    fs.mkdirSync(path.join(stage, 'src'), { recursive: true });
    const h = air.stagingHandler;
    assert.strictEqual(h.rollback({ steps: [{ name: 'stage', meta: { dir: stage } }] }).ok, true);
    assert.ok(!fs.existsSync(stage));
    const other = path.join(dataDir, 'precious'); fs.mkdirSync(other);
    assert.strictEqual(h.rollback({ steps: [{ name: 'stage', meta: { dir: other } }] }).ok, false);
    assert.ok(fs.existsSync(other), 'not removed');
    assert.strictEqual(h.rollback({ steps: [] }).ok, true);
});

test('CLI: update-check prints the hash, the changes and the install line, installs nothing, and exits 3 for a refused file', () => {
    const rel = tree(fresh('clirel'), '99.0.0');
    const zip = path.join(fresh('clizip'), 'r.zip'); fs.writeFileSync(zip, makeZip(releaseEntries(rel)));
    const d = fresh('clidata');
    const run = (args) => spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'vsa-idle.js'), 'update-check', ...args], { encoding: 'utf8', timeout: 60000, env: Object.assign({}, process.env, { VSA_IDLE_DIR: d, VSA_KEY_DIR: path.join(root, 'clikeys') }) });
    const ok = run([zip, '--sha256', sha(zip)]);
    assert.strictEqual(ok.status, 0, ok.stderr + ok.stdout);
    assert.ok(ok.stdout.includes('SHA-256: ' + sha(zip)) && ok.stdout.includes('99.0.0') && ok.stdout.includes('deploy.sh'), ok.stdout);
    assert.ok(fs.existsSync(path.join(d, 'last-update-check.json')));
    assert.ok(!fs.readFileSync(path.join(d, 'last-update-check.json'), 'utf8').includes('VSA_EXPECT_SHA256'), 'the saved report has no command');
    const bad = run([zip, '--sha256', 'b'.repeat(64)]);
    assert.strictEqual(bad.status, 3); assert.ok(bad.stdout.includes('Do not install'));
    assert.strictEqual(run([]).status, 2);
    const j = JSON.parse(run([zip, '--json']).stdout); assert.strictEqual(j.verdict, 'unpinned');
});

test('deploy.sh refuses a zip whose SHA-256 differs from VSA_EXPECT_SHA256, before it touches anything', () => {
    const zip = path.join(fresh('dz'), 'r.zip'); fs.writeFileSync(zip, makeZip([{ name: 'vsa-core/package.json', data: '{}' }]));
    const apps = fresh('apps'); fs.mkdirSync(path.join(apps, 'vsa-core'));
    const run = (hash) => spawnSync('bash', [path.join(__dirname, '..', 'deploy', 'deploy.sh'), zip], { encoding: 'utf8', timeout: 30000, env: Object.assign({}, process.env, { VSA_APPS_DIR: apps, VSA_EXPECT_SHA256: hash, VSA_SYSTEMCTL: 'false', HOME: root }) });
    const r = run('c'.repeat(64));
    assert.notStrictEqual(r.status, 0); assert.ok((r.stderr + r.stdout).includes('SHA-256'), r.stderr + r.stdout);
    assert.deepStrictEqual(fs.readdirSync(apps), ['vsa-core'], 'nothing created');
    const good = run(sha(zip));
    assert.ok((good.stdout).includes('matches the pinned value'), good.stdout + good.stderr);
});

test('integrity: a rewritten package-lock.json (npm install) is a note on an installed copy, but a difference in a release that is being checked; any other file still differs', () => {
    const d = tree(fresh('lock'), '1.0.0', { files: { 'package-lock.json': '{"a":1}' } });
    fs.writeFileSync(path.join(d, 'package-lock.json'), '{"a":2}');
    let r = integrity.verify(d);
    assert.strictEqual(r.state, 'ok'); assert.strictEqual(r.lockRewritten, true);
    assert.strictEqual(integrity.verify(d, { strictLock: true }).state, 'differs');
    fs.appendFileSync(path.join(d, 'src', 'a.js'), '// x\n');
    r = integrity.verify(d);
    assert.strictEqual(r.state, 'differs'); assert.deepStrictEqual(r.differences.map((x) => x.file), ['src/a.js']);
    const text = fs.readFileSync(path.join(__dirname, '..', 'deploy', 'deploy.sh'), 'utf8');
    assert.ok(/npm ci --no-audit/.test(text) && !/\(cd "\$NEW" && npm install/.test(text), 'deploy.sh installs with npm ci');
});
