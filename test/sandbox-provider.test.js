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
const sp = require('../src/sandbox-provider');
const { createModuleStore } = require('../src/module-store');
const { loadModules } = require('../src/web/modules');
const { tmpDir, makeModule } = require('./helpers-modules');

const root = tmpDir('vsa-sbx-');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const quiet = { info() {}, warn() {} };

const GOOD_PROBE = { noNet: true, procs: 2, noHome: true, noEtcShadow: true, tmp: true, usrWritable: false };
const fakeRun = (probe, { status = 0, channel = 'ok' } = {}) => () => ({ status, stdout: JSON.stringify(probe) + '\n', stderr: '', output: [null, null, null, channel] });
const found = (names) => (n) => (names.includes(n) ? '/usr/bin/' + n : null);

test('detect: Windows and macOS have no backend, so outside modules stay off there', () => {
    for (const platform of ['win32', 'darwin']) {
        const s = sp.detect({ platform });
        assert.strictEqual(s.level, 'unsupported');
        assert.match(s.reasons[0], new RegExp(platform));
    }
});

test('detect: without bubblewrap nothing is supported (degraded when only unshare exists, unsupported otherwise)', () => {
    assert.strictEqual(sp.detect({ platform: 'linux', which: found([]) }).level, 'unsupported');
    const d = sp.detect({ platform: 'linux', which: found(['unshare']) });
    assert.strictEqual(d.level, 'degraded');
    assert.match(d.reasons[0], /apt install bubblewrap/);
    assert.strictEqual(sp.createProvider(d).supported, false);
});

test('detect: supported only when the self-test inside bubblewrap proves every property', () => {
    const ok = sp.detect({ platform: 'linux', which: found(['bwrap']), run: fakeRun(GOOD_PROBE) });
    assert.deepStrictEqual([ok.level, ok.backend, ok.reasons], ['supported', 'bwrap', []]);
    const bad = {
        'network still there': [{ noNet: false }, /network/],
        'sees other processes': [{ procs: 40 }, /other processes/],
        'sees /home': [{ noHome: false }, /\/home/],
        'sees /etc/shadow': [{ noEtcShadow: false }, /shadow/],
        'no private tmp': [{ tmp: false }, /\/tmp/],
        'can write /usr': [{ usrWritable: true }, /\/usr/]
    };
    for (const [name, [patch, re]] of Object.entries(bad)) {
        const s = sp.detect({ platform: 'linux', which: found(['bwrap']), run: fakeRun(Object.assign({}, GOOD_PROBE, patch)) });
        assert.strictEqual(s.level, 'degraded', name);
        assert.match(s.reasons.join(' '), re, name);
        assert.strictEqual(sp.createProvider(s).supported, false, name);
    }
    const failed = sp.detect({ platform: 'linux', which: found(['bwrap']), run: () => ({ status: 1, stdout: '', stderr: 'bwrap: No permissions to create new namespace\n', output: [] }) });
    assert.strictEqual(failed.level, 'degraded');
    assert.match(failed.reasons[0], /namespace/);
    const crashed = sp.detect({ platform: 'linux', which: found(['bwrap']), run: () => { throw new Error('boom'); } });
    assert.strictEqual(crashed.level, 'degraded');
    const garbage = sp.detect({ platform: 'linux', which: found(['bwrap']), run: () => ({ status: 0, stdout: 'not json', stderr: '', output: [] }) });
    assert.strictEqual(garbage.level, 'degraded');
});

test('bwrapArgs: own namespaces for user, pid, ipc, uts and NETWORK, no environment inherited, only the listed folders, no /home, no keys', () => {
    const modDir = '/srv/mods/x', data = '/srv/data/modules/x';
    const args = sp.bwrapArgs({ nodePath: '/usr/bin/node', childFile: '/app/src/module-child.js', execArgv: ['--permission', '--allow-fs-read=/srv/mods/x'], read: ['/app/src/module-child.js', modDir], write: [data], env: { VSA_MODULE_CHILD: '1', R4R_DATA_DIR: '/x' }, exist: () => true });
    const has = (...seq) => args.some((_, i) => seq.every((s, j) => args[i + j] === s));
    for (const flag of ['--unshare-user', '--unshare-pid', '--unshare-ipc', '--unshare-uts', '--unshare-net', '--die-with-parent', '--new-session', '--clearenv']) assert.ok(args.includes(flag), flag);
    assert.ok(has('--cap-drop', 'ALL'));
    assert.ok(has('--tmpfs', '/tmp') && has('--proc', '/proc'));
    assert.ok(has('--ro-bind', modDir, modDir), 'the module folder is read-only');
    assert.ok(has('--bind', data, data), 'its data folder is writable');
    assert.ok(!args.some((a) => /^\/(home|root|etc|var|run)/.test(a) && a !== '/etc'), 'nothing of the owner is mounted');
    assert.ok(!args.includes('/home') && !args.includes('/root'));
    assert.ok(has('--setenv', 'HOME', '/tmp'), 'a private home');
    assert.ok(!args.includes('NODE_CHANNEL_FD'), 'the module talks over standard input and output, not the Node channel');
    assert.ok(sp.bwrapArgs({ nodePath: '/usr/bin/node', childFile: '/c.js', ipcChannel: true }).includes('NODE_CHANNEL_FD'), 'only the self-test uses the channel');
    assert.deepStrictEqual(args.slice(-3), ['--permission', '--allow-fs-read=/srv/mods/x', '/app/src/module-child.js'], 'the node command is last');
    assert.strictEqual(args[args.indexOf('--') + 1], '/usr/bin/node');
    // a folder that does not exist is not mounted (bubblewrap would refuse to start), a relative or odd variable name is dropped
    const lean = sp.bwrapArgs({ nodePath: '/usr/bin/node', childFile: '/c.js', read: ['/missing', 'relative/p'], write: [], env: { 'bad-name': 'x', GOOD: 'y' }, exist: (p) => !p.startsWith('/missing') });
    assert.ok(!lean.includes('/missing') && !lean.includes('relative/p'));
    assert.ok(!lean.includes('bad-name') && lean.includes('GOOD'));
});

test('provider: launch refuses when the level is not supported; a supported one starts bwrap with a message channel', () => {
    const degraded = sp.createProvider({ level: 'degraded', backend: null, reasons: ['x'], bwrap: null });
    assert.throws(() => degraded.launch({ nodePath: process.execPath, childFile: '/c.js', execArgv: [], read: [], write: [], env: {} }), /no system-level sandbox/);
    const calls = [];
    const ok = sp.createProvider({ level: 'supported', backend: 'bwrap', reasons: [], bwrap: '/usr/bin/bwrap' }, { spawn: (...a) => { calls.push(a); return { fake: true }; } });
    ok.launch({ nodePath: process.execPath, childFile: '/c.js', execArgv: [], read: [], write: [], env: {} });
    assert.strictEqual(calls[0][0], '/usr/bin/bwrap');
    assert.deepStrictEqual(calls[0][2].stdio, ['pipe', 'pipe', 'pipe']);
    assert.deepStrictEqual(Object.keys(calls[0][2].env), ['PATH'], 'the owner environment is not passed to bubblewrap either');
});

function approved(name) {
    const dir = path.join(root, name);
    const src = path.join(root, name + '-src');
    fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(src, { recursive: true });
    const configFile = path.join(dir, 'config.json'); fs.writeFileSync(configFile, '{}\n');
    const store = createModuleStore({ dir });
    store.install(makeModule(src, name + '-mod'), { configFile });
    return { dir, store, folder: store.installedPath(name + '-mod'), id: name + '-mod' };
}

test('loader: a module from outside does NOT start without a supported sandbox, and the reason is reported', () => {
    const a = approved('nosbx');
    const provider = sp.createProvider({ level: 'degraded', backend: null, reasons: ['bubblewrap ("bwrap") is not installed'], bwrap: null });
    const r = loadModules([{ path: a.folder }], { log: quiet, dataDir: path.join(a.dir, 'data'), store: a.store, sandbox: provider });
    assert.strictEqual(r.modules.length, 0);
    assert.match(r.problems.join('\n'), /no system-level sandbox is available.*bwrap.*It was not started/);
    assert.match(r.reports.find((x) => x.id === a.id).error, /no system-level sandbox/);
});

test('loader: with a supported sandbox the module is started THROUGH it, with no real home folder in its environment', async () => {
    const a = approved('withsbx');
    const launched = [];
    const provider = require('./helpers-modules').testProvider((o) => launched.push(o));
    const r = loadModules([{ path: a.folder }], { log: quiet, dataDir: path.join(a.dir, 'data'), store: a.store, sandbox: provider, env: { HOME: '/home/owner', PATH: '/usr/bin' } });
    assert.deepStrictEqual(r.modules.map((m) => m.id), [a.id]);
    await r.modules[0].handle({ method: 'GET', route: '/', body: null });
    assert.strictEqual(launched.length >= 1, true);
    assert.ok(!('HOME' in launched[0].env) && !('APPDATA' in launched[0].env), 'the real home folder is not passed on');
    assert.ok(launched[0].read.includes(fs.realpathSync(a.folder)));
    r.modules[0].stop();
});

test('loader: modules that ship with this program are not affected by the sandbox level (they keep the permission model)', () => {
    const provider = sp.createProvider({ level: 'unsupported', backend: null, reasons: ['none'], bwrap: null });
    const { BUNDLED } = require('../src/bundled-modules');
    const dir = BUNDLED['farm-insights'] || Object.values(BUNDLED)[0];
    const r = loadModules([{ path: dir }], { log: quiet, dataDir: path.join(root, 'shipped-data'), sandbox: provider, store: null });
    assert.ok(r.modules.length === 1, r.problems.join('; '));
    r.modules.forEach((m) => m.stop());
});

test('probe: /home may exist only as the parent of the bound node folder (node installed under a home folder), anything else there is a leak', () => {
    const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-probe-'));
    try {
        const home = path.join(tmp, 'home'), root = path.join(tmp, 'root');
        const nodeDir = path.join(home, 'admin', '.nvm', 'bin');
        fs.mkdirSync(nodeDir, { recursive: true }); fs.mkdirSync(root);
        fs.writeFileSync(path.join(nodeDir, 'node'), 'x');
        const run = (allowed) => JSON.parse(spawnSync(process.execPath, ['-e', sp.probeScript(allowed, [home, root])], { encoding: 'utf8' }).stdout).noHome;
        assert.strictEqual(run([nodeDir]), true, 'only the bound folder and its parents');
        assert.strictEqual(run([]), false, 'a visible home folder without a reason');
        fs.mkdirSync(path.join(home, 'admin', '.config'));
        assert.strictEqual(run([nodeDir]), false, 'a sibling folder (the data) is a leak');
        fs.rmdirSync(path.join(home, 'admin', '.config'));
        fs.writeFileSync(path.join(root, 'secret'), 'x');
        assert.strictEqual(run([nodeDir]), false, 'anything under /root is a leak');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
