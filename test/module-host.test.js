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
const { startModule, permissionFlags, sandboxPaths } = require('../src/module-host');
const { loadModules } = require('../src/web/modules');

const SUPPORTED = Boolean(permissionFlags());
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-modhost-'));
const started = [];
test.after(() => { started.forEach((m) => m.stop()); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

const SERVER = `
'use strict';
const fs = require('fs');
exports.create = ({ options, log, dataDir, profileNames, sessions, twofa }) => ({
    async handle({ method, route, body }) {
        const code = (fn) => { try { fn(); return 'allowed'; } catch (e) { return e.code || e.message; } };
        if (route === 'probe') {
            return {
                readOutside: code(() => fs.readFileSync(options.secretFile, 'utf8')),
                readOwn: code(() => fs.readFileSync(__filename, 'utf8')),
                writeAllowed: code(() => fs.writeFileSync(options.writeDir + '/ok.txt', 'x')),
                writeOutside: code(() => fs.writeFileSync(options.outsideDir + '/bad.txt', 'x')),
                spawn: code(() => require('child_process').execSync('echo hi')),
                worker: code(() => new (require('worker_threads').Worker)('1', { eval: true })),
                dataDir,
                envKeys: Object.keys(process.env).sort(),
                hasSessions: sessions !== null
            };
        }
        if (route === 'guard') return twofa.state();
        if (route === 'token') return twofa.code(body.login);
        if (route === 'names') return [...(await profileNames()).entries()];
        if (route === 'export') return sessions.exportSessions();
        if (route === 'throw') throw Object.assign(new Error('nope'), { status: 418 });
        return { method, route, body };
    }
});
`;

function makeModule(extra = {}) {
    const dir = fs.mkdtempSync(path.join(tmp, 'm-'));
    fs.writeFileSync(path.join(dir, 'server.js'), SERVER);
    fs.writeFileSync(path.join(dir, 'view.js'), '//');
    const manifest = Object.assign({ id: 'probe', title: 'Probe', needs: ['profileNames', 'sessions', 'twofa'], sandbox: { read: [], write: ['{MODULE}/out'] } }, extra);
    fs.writeFileSync(path.join(dir, 'module.json'), JSON.stringify(manifest));
    return dir;
}

function setup(grant, extraManifest) {
    const dir = makeModule(extraManifest);
    const secretFile = path.join(tmp, 'tokens.json');
    const outsideDir = path.join(tmp, 'outside');
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.writeFileSync(secretFile, 'SECRET');
    const calls = [];
    const caps = () => ({
        profileNames: () => [['alpha', 'Alpha Name']],
        sessions: { list: () => [], renew: () => false, exportSessions: () => { calls.push('export'); return true; } },
        twofa: { state: () => ({ accounts: [{ id: 'h1', label: 'Alpha Name', n: 1, guard: true, pending: false, canSetup: false }] }), code: (id) => ({ code: id === 'h1' ? 'ABCDE' : 'ZZZZZ', secondsLeft: 9 }) }
    });
    const warnings = [];
    const log = { info() {}, warn: (m) => warnings.push(m) };
    const { modules } = loadModules([{ path: dir, options: { secretFile, writeDir: path.join(dir, 'out'), outsideDir }, grant }], { verify: false, log, caps });
    assert.strictEqual(modules.length, 1);
    return { mod: modules[0], calls, warnings, dir };
}

test('the sandbox: no reading outside the listed files, no writing outside the listed folders, no processes, no workers', { skip: !SUPPORTED }, async () => {
    const { mod } = setup(['twofa']);
    const probe = await mod.handle({ method: 'GET', route: 'probe', body: {} });
    assert.strictEqual(probe.readOutside, 'ERR_ACCESS_DENIED');
    assert.strictEqual(probe.readOwn, 'allowed');
    assert.strictEqual(probe.writeAllowed, 'allowed');
    assert.strictEqual(probe.writeOutside, 'ERR_ACCESS_DENIED');
    assert.strictEqual(probe.spawn, 'ERR_ACCESS_DENIED');
    assert.strictEqual(probe.worker, 'ERR_ACCESS_DENIED');
    assert.strictEqual(probe.dataDir, null, 'the data folder is not given to a sandboxed module');
    assert.strictEqual(probe.hasSessions, false);
    for (const secretName of ['CREDENTIALS_DIRECTORY', 'VSA_SESSIONS_KEY_FILE', 'VSA_GUARD_KEY_FILE', 'VSA_KEY_DIR', 'NODE_OPTIONS']) assert.ok(!probe.envKeys.includes(secretName), secretName);
    mod.stop();
});

test('capabilities: only what is granted works, the rest answers 403; results cross the process boundary', { skip: !SUPPORTED }, async () => {
    const { mod, calls } = setup(['twofa', 'profileNames', 'sessions']);
    assert.deepStrictEqual((await mod.handle({ method: 'POST', route: 'guard', body: {} })).accounts.map((a) => a.label), ['Alpha Name']);
    assert.deepStrictEqual(await mod.handle({ method: 'GET', route: 'names', body: {} }), [['alpha', 'Alpha Name']]);
    assert.strictEqual(await mod.handle({ method: 'POST', route: 'export', body: {} }), true);
    assert.deepStrictEqual(calls, ['export']);
    const noTwofa = setup(['profileNames']);
    await assert.rejects(noTwofa.mod.handle({ method: 'POST', route: 'token', body: { login: 'h1' } }), (e) => e.status === 403 && /not granted "twofa"/.test(e.message));
    noTwofa.mod.stop();
    await assert.rejects(mod.handle({ method: 'GET', route: 'throw', body: {} }), (e) => e.status === 418 && e.message === 'nope');
    assert.deepStrictEqual(await mod.handle({ method: 'POST', route: 'echo', body: { a: 1 } }), { method: 'POST', route: 'echo', body: { a: 1 } });
    mod.stop();
});

test('without a grant a module gets nothing; a grant is cut down to what the manifest asks for', { skip: !SUPPORTED }, async () => {
    const none = setup(undefined);
    await assert.rejects(none.mod.handle({ method: 'POST', route: 'guard', body: {} }), (e) => e.status === 403);
    assert.strictEqual((await none.mod.handle({ method: 'GET', route: 'probe', body: {} })).hasSessions, false);
    none.mod.stop();
    const wide = setup(['twofa', 'profileNames'], { needs: ['twofa'] });
    assert.strictEqual((await wide.mod.handle({ method: 'POST', route: 'guard', body: {} })).accounts.length, 1);
    await assert.rejects(wide.mod.handle({ method: 'GET', route: 'names', body: {} }), /profileNames is not a function/, 'cut to what the manifest asks for: not granted although the config lists it');
    wide.mod.stop();
});

test('a module that crashes is reported, then started again on the next request', { skip: !SUPPORTED }, async () => {
    const dir = makeModule();
    fs.writeFileSync(path.join(dir, 'server.js'), `exports.create = () => ({ handle: async ({ route }) => { if (route === 'die') process.exit(3); return 'alive'; } });`);
    const warnings = [];
    const { modules } = loadModules([{ path: dir, options: {}, grant: [] }], { verify: false, log: { info() {}, warn: (m) => warnings.push(m) }, caps: () => ({}) });
    const mod = modules[0];
    assert.strictEqual(await mod.handle({ method: 'GET', route: 'x', body: {} }), 'alive');
    await assert.rejects(mod.handle({ method: 'GET', route: 'die', body: {} }), (e) => e.status === 503);
    assert.strictEqual(await mod.handle({ method: 'GET', route: 'x', body: {} }), 'alive');
    assert.ok(warnings.some((w) => /stopped \(exit 3\)/.test(w)));
    mod.stop();
});

test('a module whose create() fails is reported on the first request, not silently ignored', { skip: !SUPPORTED }, async () => {
    const dir = makeModule();
    fs.writeFileSync(path.join(dir, 'server.js'), `exports.create = () => { throw new Error('bad options'); };`);
    const { modules } = loadModules([{ path: dir, options: {}, grant: [] }], { verify: false, log: { info() {}, warn() {} }, caps: () => ({}) });
    await assert.rejects(modules[0].handle({ method: 'GET', route: 'x', body: {} }), /bad options/);
    modules[0].stop();
});

test('sandbox paths: placeholders, relative paths from the module folder, nothing else', () => {
    const p = sandboxPaths({ read: ['../src', '{R4R_DATA}/steamprofiles.db*'], write: ['{R4R_CONTROL}'], addons: true }, { dir: '/opt/app/r4r/panel-module', options: {}, env: { R4R_DATA_DIR: '/data/r4r' }, home: '/home/u' });
    assert.ok(p.read.includes(path.resolve('/opt/app/r4r/src')));
    assert.ok(p.read.includes(path.resolve('/data/r4r/steamprofiles.db*')));
    assert.deepStrictEqual(p.write, [path.resolve('/home/u/.config/r4r/panel')]);
    assert.strictEqual(p.addons, true);
    assert.ok(!p.read.some((x) => x.endsWith('tokens.json')));
    assert.throws(() => sandboxPaths({ read: ['{NOPE}/x'] }, { dir: '/m' }), /unknown placeholder/);
    assert.throws(() => sandboxPaths({ read: ['a,b'] }, { dir: '/m' }), /not valid/);
});

test('an old Node without the permission model is refused, not silently run unprotected', () => {
    assert.strictEqual(permissionFlags(new Set()), null);
    assert.deepStrictEqual(permissionFlags(new Set(['--experimental-permission'])), { on: '--experimental-permission', addons: false });
});

// ---- the bundled 2FA module, really started in its sandbox (steam-user is loaded lazily) ----

const { BUNDLED } = require('../src/bundled-modules');

test('bundled 2FA page in the sandbox: it holds only the `twofa` capability; codes come from the main process, no token or secret ever reaches it', { skip: !SUPPORTED }, async () => {
    const asked = [];
    const caps = () => ({
        twofa: {
            state: () => ({ accounts: [{ id: 'h1', label: 'Alice Public', n: 1, guard: true, pending: false, canSetup: false }, { id: 'h2', label: null, n: 2, guard: false, pending: false, canSetup: true }] }),
            codes: () => ({ codes: [{ id: 'h1', label: 'Alice Public', n: 1 }] }),
            code: (id) => { asked.push(id); return id === 'h1' ? { code: 'ABCDE', secondsLeft: 17 } : null; },
            begin: () => ({ ok: true }), finish: () => ({ ok: true }), cancel: () => ({ ok: true })
        }
    });
    const { modules, problems } = loadModules([{ path: BUNDLED.twofa, options: {} }], { log: { info() {}, warn() {} }, caps });
    assert.deepStrictEqual(problems, []);
    const mod = modules[0];
    const state = await mod.handle({ method: 'GET', route: 'state', body: {} });
    assert.deepStrictEqual(state.accounts.map((a) => [a.label, a.guard, a.canSetup]), [['Alice Public', true, false], [null, false, true]]);
    const codes = await mod.handle({ method: 'GET', route: 'codes', body: {} });
    assert.strictEqual(asked.length, 0, 'listing never asks for a code');
    const { code, secondsLeft } = await mod.handle({ method: 'POST', route: 'code', body: { id: codes.codes[0].id } });
    assert.deepStrictEqual([code, secondsLeft], ['ABCDE', 17]);
    assert.deepStrictEqual(asked, ['h1'], 'one code, for the one account that was clicked');
    assert.ok(!JSON.stringify([state, codes]).includes('ABCDE'), 'no code in a list');
    await assert.rejects(mod.handle({ method: 'POST', route: 'nope', body: {} }), (e) => e.status === 404);
    mod.stop();
});
