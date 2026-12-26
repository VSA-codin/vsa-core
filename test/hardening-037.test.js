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
const { execFileSync } = require('node:child_process');
const { runChecks } = require('../src/doctor');
const { validate } = require('../src/config');
const { tmpDir } = require('./helpers-modules');

const ROOT = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

test('node support: engines lists only LTS lines 22.13+, 24 and 26+; Node 20 is not accepted', () => {
    assert.strictEqual(pkg.engines.node, '^22.13.0 || ^24.0.0 || >=26.0.0');
    assert.ok(!/20/.test(pkg.engines.node));
});

test('doctor: Node 20, 22.12 and 18 fail; 22.13, 24 and 26 pass; odd (Current) lines only warn', async () => {
    const dir = tmpDir('vsa-doc-');
    try {
        const store = { dir, listAccounts: () => [], getWebAuth: () => null };
        const status = async (v) => (await runChecks({ store, loadConfig: () => validate({}), configFile: path.join(dir, 'config.json'), nodeVersion: v, offline: true })).find((r) => r.name === 'Node.js').status;
        for (const v of ['18.19.0', '20.19.0', '22.12.0']) assert.strictEqual(await status(v), 'fail', v);
        for (const v of ['22.13.0', '22.23.5', '24.1.0', '26.0.0']) assert.strictEqual(await status(v), 'ok', v);
        for (const v of ['23.5.0', '25.0.0']) assert.strictEqual(await status(v), 'warn', v);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('modules: running one inside the panel process is refused outside the test suite', () => {
    // a child process WITHOUT NODE_TEST_CONTEXT behaves like a normal run
    const env = Object.assign({}, process.env); delete env.NODE_TEST_CONTEXT;
    const out = execFileSync(process.execPath, ['-e', `
        const { loadModules } = require(${JSON.stringify(path.join(ROOT, 'src', 'web', 'modules.js'))});
        try { loadModules([], { unsafeInProcessForTests: true, log: null, dataDir: '/tmp' }); console.log('ACCEPTED'); } catch (e) { console.log('REFUSED ' + e.message); }
    `], { env, encoding: 'utf8' });
    assert.match(out, /^REFUSED Modules cannot run inside the panel process/);
});

test('config: an old "isolateModules": false still loads (the program then starts no module), true is the default', () => {
    assert.strictEqual(validate({}).isolateModules, true);
    assert.strictEqual(validate({ isolateModules: false }).isolateModules, false);
    assert.throws(() => validate({ isolateModules: 'no' }), /isolateModules/);
});

test('bin: "isolateModules": false switches every module off with a warning and the loader has no isolate switch any more', () => {
    const bin = fs.readFileSync(path.join(ROOT, 'bin', 'vsa-idle.js'), 'utf8');
    assert.ok(/config\.isolateModules === false \? \[\]/.test(bin));
    assert.ok(!/isolate: config\.isolateModules/.test(bin));
    const loader = fs.readFileSync(path.join(ROOT, 'src', 'web', 'modules.js'), 'utf8');
    assert.ok(!/isolate = false/.test(loader), 'no "isolate = false" default');
    const docs = ['README.md', 'SECURITY.md', 'docs/VERIFY.md'].map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
    assert.ok(!/stop-?gap set `"isolateModules": false`/.test(docs), 'no advice to turn isolation off');
});
