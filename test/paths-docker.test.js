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
const { resolveDirs } = require('../src/paths');
const backup = require('../src/backup');
const { createVault } = require('../src/vault');
const { tmpDir } = require('./helpers-modules');

const ROOT = path.join(__dirname, '..');

test('paths: the defaults are what the code that writes the files uses (Linux home)', () => {
    const d = resolveDirs({ env: {}, platform: 'linux', home: '/home/u', root: '/app' });
    assert.deepStrictEqual([d.vsa, d.keys, d.r4rConfig, d.r4rControl, d.r4rApp, d.separateControl], ['/home/u/.config/vsa-idle', '/home/u/.config/vsa-keys', '/home/u/.config/r4r', '/home/u/.config/r4r/panel', '/app/r4r', false]);
});

test('paths: with VSA_IDLE_DIR=/data/vsa-idle the R4R folder is NOT guessed as /data/r4r (the 0.36.0 bug)', () => {
    const d = resolveDirs({ env: { VSA_IDLE_DIR: '/data/vsa-idle' }, platform: 'linux', home: '/home/node', root: '/app' });
    assert.strictEqual(d.vsa, '/data/vsa-idle');
    assert.strictEqual(d.r4rConfig, '/home/node/.config/r4r', 'what steam-2fa store.js uses without R4R_2FA_DIR');
    assert.notStrictEqual(d.r4rConfig, '/data/r4r');
});

test('paths: every folder can be set; a control folder outside the secrets folder is reported as separate', () => {
    const env = { VSA_IDLE_DIR: '/data/vsa-idle', VSA_KEY_DIR: '/keys', R4R_DATA_DIR: '/data/r4r-data', R4R_CONTROL_DIR: '/data/r4r-control', R4R_2FA_DIR: '/data/r4r-secrets' };
    const d = resolveDirs({ env, platform: 'linux', home: '/home/node', root: '/app' });
    assert.deepStrictEqual([d.vsa, d.keys, d.r4rApp, d.r4rControl, d.r4rConfig, d.separateControl], ['/data/vsa-idle', '/keys', '/data/r4r-data', '/data/r4r-control', '/data/r4r-secrets', true]);
});

test('paths: the vault uses the same key folder as the resolver', () => {
    for (const [env, platform] of [[{}, 'linux'], [{ VSA_KEY_DIR: '/keys' }, 'linux'], [{ XDG_CONFIG_HOME: '/x' }, 'linux'], [{ APPDATA: 'C:\\A' }, 'win32']]) {
        assert.strictEqual(createVault({ env, homedir: '/home/u', platform }).keyDir(), resolveDirs({ env, platform, home: '/home/u' }).keys);
    }
});

test('backup: a control folder outside the secrets folder is collected, planned and restored under r4r-control; keys never', () => {
    const root = tmpDir('vsa-bk-');
    try {
        const dirs = { vsa: path.join(root, 'vsa'), r4rConfig: path.join(root, 'sec'), r4rControl: path.join(root, 'ctl'), r4rApp: path.join(root, 'app') };
        for (const d of Object.values(dirs)) fs.mkdirSync(d);
        fs.writeFileSync(path.join(dirs.vsa, 'config.json'), '{}');
        fs.writeFileSync(path.join(dirs.r4rConfig, 'steam-2fa.json'), '{"a":1}');
        fs.writeFileSync(path.join(dirs.r4rControl, 'paused.json'), '{}');
        fs.mkdirSync(path.join(root, 'keys')); fs.writeFileSync(path.join(root, 'keys', 'sessions.key'), 'K');
        const found = backup.collect(dirs);
        assert.deepStrictEqual(found.map((f) => f.path).sort(), ['r4r-config/steam-2fa.json', 'r4r-control/paused.json', 'vsa/config.json']);
        assert.ok(!found.some((f) => /\.key$/.test(f.abs)), 'no key file in a backup');
        assert.ok(backup.safePath('r4r-control/paused.json'));
        const planned = backup.plan(found.map((f) => ({ path: f.path, data: Buffer.from('x') })), dirs);
        assert.strictEqual(planned.find((p) => p.path === 'r4r-control/paused.json').target, path.join(dirs.r4rControl, 'paused.json'));
        assert.throws(() => backup.plan([{ path: 'r4r-control/x', data: Buffer.from('x') }], { vsa: dirs.vsa }), /No folder is known/);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('docker: the files keep the hardening and name every data folder; volumes match the environment', () => {
    const compose = fs.readFileSync(path.join(ROOT, 'docker-compose.yml'), 'utf8');
    const docker = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
    for (const must of ['read_only: true', 'no-new-privileges:true', '- ALL', '127.0.0.1:8787:8787', 'init: true', 'pids_limit', 'mem_limit']) assert.ok(compose.includes(must), 'compose: ' + must);
    assert.ok(!/docker\.sock/.test(compose.replace(/#.*$/gm, '')) && !/docker\.sock/.test(docker.replace(/#.*$/gm, '')), 'no Docker socket');
    assert.ok(!/privileged|network_mode:\s*host/.test(compose));
    for (const [name, value] of [['VSA_IDLE_DIR', '/data/vsa-idle'], ['VSA_KEY_DIR', '/keys'], ['R4R_DATA_DIR', '/data/r4r-data'], ['R4R_CONTROL_DIR', '/data/r4r-control'], ['R4R_2FA_DIR', '/data/r4r-secrets']]) {
        assert.ok(new RegExp(name + ':\\s*' + value.replace(/\//g, '\\/')).test(compose), 'compose sets ' + name);
        assert.ok(docker.includes(name + '=' + value), 'Dockerfile sets ' + name);
    }
    assert.ok(/vsa-core-data:\/data\b/.test(compose) && /vsa-core-keys:\/keys\b/.test(compose));
    assert.ok(/USER node/.test(docker) && /HEALTHCHECK/.test(docker));
    // every folder the program writes lies under a mounted volume
    for (const v of ['/data/vsa-idle', '/data/r4r-data', '/data/r4r-control', '/data/r4r-secrets', '/keys']) assert.ok(v.startsWith('/data/') || v === '/keys');
});
