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
const integrity = require('../src/integrity');
const { tmpDir } = require('./helpers-modules');

const base = tmpDir('vsa-integ-');
test.after(() => fs.rmSync(base, { recursive: true, force: true }));
let n = 0;
function tree() {
    const root = path.join(base, 't' + (n++));
    const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
    put('package.json', '{"version":"1.0.0"}');
    put('bin/app.js', 'core');
    put('src/a.js', 'a');
    put('modules/news/server.js', 'news');
    put('modules/news/module.json', '{}');
    put('modules/maps/server.js', 'maps');
    put('modules/_shared/lib.js', 'shared');
    put('twofa/panel-module/server.js', 'twofa');
    put('node_modules/dep/index.js', 'ignored');
    put('test/x.test.js', 'ignored');
    return { root, put };
}

test('a clean tree matches its manifest; node_modules and tests are not part of it', () => {
    const { root } = tree();
    const m = integrity.buildManifest(root);
    assert.ok(!Object.keys(m.files).some((f) => f.startsWith('node_modules') || f.startsWith('test/')));
    assert.strictEqual(m.version, '1.0.0');
    const r = integrity.verify(root, { manifest: m });
    assert.strictEqual(r.state, 'ok');
    assert.strictEqual(r.checked, Object.keys(m.files).length);
});

test('changed, missing and extra files are named with their component and meaning; a changed module affects only that module', () => {
    const { root, put } = tree();
    const m = integrity.buildManifest(root);
    put('modules/news/server.js', 'news CHANGED');
    fs.rmSync(path.join(root, 'modules/maps/module.json'), { force: true });
    put('modules/maps/extra.js', 'planted');
    const r = integrity.verify(root, { manifest: m });
    assert.strictEqual(r.state, 'differs');
    const by = Object.fromEntries(r.differences.map((d) => [d.file, d]));
    assert.strictEqual(by['modules/news/server.js'].kind, 'changed');
    assert.strictEqual(by['modules/maps/extra.js'].kind, 'extra');
    assert.strictEqual(by['modules/news/server.js'].component, 'news');
    assert.match(by['modules/news/server.js'].impact, /will not be started/);
    assert.deepStrictEqual(r.affectedModules, ['maps', 'news']);
    assert.strictEqual(r.allModules, false);
    assert.ok(!r.differences.some((d) => d.componentKind === 'core'));
});

test('a core difference is reported as core with the honest meaning; shared module code affects every module; the twofa page counts as a module', () => {
    const { root, put } = tree();
    const m = integrity.buildManifest(root);
    put('src/a.js', 'tampered');
    let r = integrity.verify(root, { manifest: m });
    assert.strictEqual(r.differences[0].componentKind, 'core');
    assert.match(r.differences[0].impact, /cannot vouch for itself/);
    assert.deepStrictEqual(r.affectedModules, []);
    put('modules/_shared/lib.js', 'x');
    put('twofa/panel-module/server.js', 'x');
    r = integrity.verify(root, { manifest: m });
    assert.strictEqual(r.allModules, true);
    assert.ok(r.affectedModules.includes('twofa'));
});

test('filterModules leaves out only the modules whose folder holds a difference (and everything under shared code)', () => {
    const { root, put } = tree();
    const m = integrity.buildManifest(root);
    const entries = ['news', 'maps'].map((id) => ({ path: path.join(root, 'modules', id) })).concat([{ path: path.join(base, 'outside-module') }]);
    put('modules/news/server.js', 'changed');
    let r = integrity.verify(root, { manifest: m });
    let f = integrity.filterModules(entries, r, root);
    assert.deepStrictEqual(f.keep.map((e) => path.basename(e.path)), ['maps', 'outside-module']);
    assert.strictEqual(f.skipped.length, 1);
    put('modules/_shared/lib.js', 'changed');
    r = integrity.verify(root, { manifest: m });
    f = integrity.filterModules(entries, r, root);
    assert.deepStrictEqual(f.keep.map((e) => path.basename(e.path)), ['outside-module'], 'a module the owner added from outside the program folder is not part of the manifest');
    assert.strictEqual(integrity.filterModules(entries, { state: 'ok' }, root).keep.length, 3);
});

test('no manifest and an unusable manifest are reported as such, never as "ok"', () => {
    const { root } = tree();
    assert.strictEqual(integrity.verify(root).state, 'no-manifest');
    fs.writeFileSync(path.join(root, integrity.MANIFEST), '{ broken');
    assert.strictEqual(integrity.verify(root).state, 'manifest-unusable');
    fs.writeFileSync(path.join(root, integrity.MANIFEST), JSON.stringify({ schema: 99, files: {} }));
    assert.strictEqual(integrity.verify(root).state, 'manifest-unusable');
});

test('the real program tree: the manifest script writes a manifest that verifies, and "vsa-idle integrity" exits 3 after a change', () => {
    const root = path.join(__dirname, '..');
    const out = path.join(base, 'copy');
    fs.cpSync(root, out, { recursive: true, filter: (s) => !/node_modules|[\\/]\.git|[\\/]test[\\/]|[\\/]docs[\\/]/.test(s) });
    const make = spawnSync(process.execPath, [path.join(out, 'scripts', 'make-manifest.js')], { encoding: 'utf8' });
    assert.strictEqual(make.status, 0, make.stderr);
    const bin = path.join(out, 'bin', 'vsa-idle.js');
    const env = Object.assign({}, process.env, { VSA_IDLE_DIR: path.join(base, 'data'), VSA_KEY_DIR: path.join(base, 'keys') });
    const ok = spawnSync(process.execPath, [bin, 'integrity'], { encoding: 'utf8', env, cwd: out });
    assert.strictEqual(ok.status, 0, ok.stdout + ok.stderr);
    assert.match(ok.stdout, /\[ok\] no difference/);
    fs.appendFileSync(path.join(out, 'src', 'flow.js'), '\n// edited\n');
    const bad = spawnSync(process.execPath, [bin, 'integrity'], { encoding: 'utf8', env, cwd: out });
    assert.strictEqual(bad.status, 3);
    assert.match(bad.stdout, /\[CHANGED\] src\/flow\.js/);
    assert.match(bad.stdout, /not proof of an attack/);
});
