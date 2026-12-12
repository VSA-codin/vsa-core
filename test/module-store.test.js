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
const { createModuleStore, ModuleStoreError } = require('../src/module-store');
const { createModuleCenter } = require('../src/module-center');
const { scanModule } = require('../src/module-scan');
const { loadModules } = require('../src/web/modules');
const { tmpDir, makeModule } = require('./helpers-modules');

const root = tmpDir('vsa-store-');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const quiet = { info() {}, warn() {} };

function setup(name) {
    const dir = path.join(root, name);
    const src = path.join(root, name + '-src');
    fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(src, { recursive: true });
    const configFile = path.join(dir, 'config.json');
    fs.writeFileSync(configFile, '{}\n');
    return { dir, src, configFile, store: createModuleStore({ dir }) };
}
const listed = (configFile) => (JSON.parse(fs.readFileSync(configFile, 'utf8')).modules || []);

test('store: add copies the files, writes the approval and lists the module', () => {
    const { dir, src, configFile, store } = setup('add');
    const source = makeModule(src, 'my-mod', { manifest: { needs: ['farmRead'] } });
    const r = store.install(source, { configFile, grant: ['farmRead'] });
    assert.strictEqual(r.id, 'my-mod');
    assert.ok(fs.existsSync(path.join(dir, 'modules-installed', 'my-mod', 'module.json')));
    assert.strictEqual(store.check('my-mod', scanModule(store.installedPath('my-mod'))), null);
    assert.deepStrictEqual(listed(configFile).map((m) => [path.basename(m.path), m.grant]), [['my-mod', ['farmRead']]]);
    assert.strictEqual(fs.statSync(path.join(dir, 'module-approvals.json')).mode & 0o077, 0, 'approvals are private');
    assert.throws(() => store.install(source, { configFile }), /already added/);
});

test('store: a module with a block is not added; secret grants and grants beyond its needs are refused', () => {
    const { src, configFile, store } = setup('refuse');
    const bad = makeModule(src, 'bad-mod', { files: { 'server.js': "eval('1');" } });
    assert.throws(() => store.install(bad, { configFile }), (e) => e instanceof ModuleStoreError && e.report && e.report.verdict === 'blocked');
    assert.strictEqual(store.isInstalled('bad-mod'), false);
    const ok = makeModule(src, 'ok-mod', { manifest: { needs: ['farmRead'] } });
    assert.throws(() => store.install(ok, { configFile, grant: ['tokens'] }), /may list only what the module asks/);
    assert.throws(() => store.install(ok, { configFile, grant: ['statsRead'] }), /may list only what the module asks/);
    assert.deepStrictEqual(listed(configFile), []);
});

test('store: the id of a module that ships with the program cannot be taken', () => {
    const { src, store } = setup('shipped');
    const clash = makeModule(src, 'steam-news-watch');
    assert.throws(() => store.install(clash), /ships with the program/);
});

test('store: a changed file after approval is refused until approved again; update resets nothing silently', () => {
    const { src, configFile, store } = setup('tamper');
    store.install(makeModule(src, 'tamper-mod'), { configFile });
    const folder = store.installedPath('tamper-mod');
    assert.strictEqual(store.check('tamper-mod', scanModule(folder)), null);
    fs.appendFileSync(path.join(folder, 'server.js'), '\n// edited later\n');
    assert.match(store.check('tamper-mod', scanModule(folder)), /changed since you approved/);
    store.approve('tamper-mod', scanModule(folder), 'approve');
    assert.strictEqual(store.check('tamper-mod', scanModule(folder)), null);
    assert.match(store.check('nobody', scanModule(folder)), /not approved/);
});

test('store: hidden files and links make the scan block the module, so nothing odd is ever copied', () => {
    const { src, configFile, store } = setup('copy');
    const source = makeModule(src, 'copy-mod');
    fs.writeFileSync(path.join(source, '.hidden'), 'x');
    assert.throws(() => store.install(source, { configFile }), /safety check/);
    fs.rmSync(path.join(source, '.hidden'));
    fs.symlinkSync('/etc/hostname', path.join(source, 'link.txt'));
    assert.throws(() => store.install(source, { configFile }), /safety check/);
    fs.rmSync(path.join(source, 'link.txt'));
    store.install(source, { configFile });
    assert.deepStrictEqual(fs.readdirSync(store.installedPath('copy-mod')).sort(), ['module.json', 'server.js', 'view.js']);
});

test('store: remove deletes the folder, the approval and the config entry; the limit of 8 holds', () => {
    const { src, configFile, store } = setup('remove');
    store.install(makeModule(src, 'gone-mod'), { configFile });
    assert.strictEqual(store.remove('gone-mod', { configFile }), true);
    assert.strictEqual(store.isInstalled('gone-mod'), false);
    assert.strictEqual(store.approval('gone-mod'), null);
    assert.deepStrictEqual(listed(configFile), []);
    assert.throws(() => store.remove('gone-mod', { configFile }), /No added module/);
    const MAX = require('../src/module-limits').MAX_MODULES;
    for (let i = 0; i < MAX; i++) store.install(makeModule(src, 'lim-mod-' + i), { configFile });
    assert.strictEqual(listed(configFile).length, MAX);
    assert.throws(() => store.install(makeModule(src, 'lim-mod-over'), { configFile }), new RegExp('at most ' + MAX));
});

test('loader: a blocked module, an unapproved added module and a module changed after approval do not start; an approved one does', () => {
    const { dir, src, configFile, store } = setup('loader');
    const data = path.join(dir, 'data');
    const load = (folder) => loadModules([{ path: folder }], { log: quiet, dataDir: data, store, unsafeInProcessForTests: true });
    // blocked
    const bad = makeModule(src, 'ld-bad', { files: { 'server.js': "const c = require('child_process');" } });
    let r = load(bad);
    assert.strictEqual(r.modules.length, 0);
    assert.match(r.problems.join('\n'), /blocked by the safety check/);
    // clean but never approved
    const loose = makeModule(src, 'ld-loose');
    r = load(loose);
    assert.strictEqual(r.modules.length, 0);
    assert.match(r.problems.join('\n'), /not approved/);
    // added and approved
    store.install(makeModule(src, 'ld-ok'), { configFile });
    const folder = store.installedPath('ld-ok');
    r = load(folder);
    assert.deepStrictEqual(r.modules.map((m) => m.id), ['ld-ok']);
    // changed afterwards
    fs.appendFileSync(path.join(folder, 'view.js'), '\n// changed\n');
    r = load(folder);
    assert.strictEqual(r.modules.length, 0);
    assert.match(r.problems.join('\n'), /changed since you approved/);
});

test('module center: lists shipped and added modules; refuses to switch on a blocked or unapproved one', () => {
    const { dir, src, configFile, store } = setup('center');
    store.install(makeModule(src, 'ctr-mod'), { configFile });
    const center = createModuleCenter({ configFile, store, getLoaded: () => ({ modules: [], problems: [] }), log: quiet });
    const snap = center.snapshot();
    assert.strictEqual(snap.limit, require('../src/module-limits').MAX_MODULES);
    assert.ok(snap.modules.some((m) => m.key === 'steam-news-watch' && m.source === 'bundled'));
    const mine = snap.modules.find((m) => m.key === 'ctr-mod');
    assert.strictEqual(mine.source, 'added');
    assert.strictEqual(mine.approved, true);
    assert.strictEqual(mine.enabled, true, 'install lists it');
    assert.strictEqual(mine.restartNeeded, true, 'listed but not running yet');
    // switch off / on
    assert.strictEqual(center.set('ctr-mod', false).modules.find((m) => m.key === 'ctr-mod').enabled, false);
    assert.strictEqual(center.set('ctr-mod', true).modules.find((m) => m.key === 'ctr-mod').enabled, true);
    // tampered: cannot be switched on from the panel
    center.set('ctr-mod', false);
    fs.appendFileSync(path.join(store.installedPath('ctr-mod'), 'server.js'), '\n// edit\n');
    const again = createModuleCenter({ configFile, store, getLoaded: () => ({ modules: [], problems: [] }), log: quiet });
    assert.throws(() => again.set('ctr-mod', true), /not approved/);
    assert.throws(() => again.set('no-such', true), /No such module/);
    assert.throws(() => again.set('twofa', false), /part of the program/);
    // the panel never gains the power to add code
    assert.ok(!('install' in center) && !('add' in center));
});

test('the module limit is one number for the config check, the store and the panel, and it is large enough for every bundled module plus some of your own', () => {
    const { MAX_MODULES } = require('../src/module-limits');
    const fs = require('node:fs'); const path = require('node:path');
    const bundled = fs.readdirSync(path.join(__dirname, '..', 'modules')).filter((d) => fs.existsSync(path.join(__dirname, '..', 'modules', d, 'module.json'))).length;
    assert.ok(MAX_MODULES >= bundled + 8, 'bundled ' + bundled + ', limit ' + MAX_MODULES);
    const { validate } = require('../src/config');
    const list = Array.from({ length: MAX_MODULES }, (_, i) => ({ path: '/tmp/m' + i }));
    assert.doesNotThrow(() => validate({ modules: list }));
    assert.throws(() => validate({ modules: list.concat([{ path: '/tmp/over' }]) }), /at most 40/);
});
test('the panel code does not append the same hint again on every refresh', () => {
    const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'web', 'public', 'app.js'), 'utf8');
    assert.ok(/\$\('mods-add'\)\.textContent = '';\s*\/\/[^\n]*\n\s*fill\(\$\('mods-add'\)/.test(src));
    assert.ok(/\$\('api-help'\)\.textContent = '';\s*\n\s*fill\(\$\('api-help'\)/.test(src));
});
