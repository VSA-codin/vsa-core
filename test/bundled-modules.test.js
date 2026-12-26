/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const bundled = require('../src/bundled-modules');
const { loadModules } = require('../src/web/modules');

function tmpConfig(content) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-bm-'));
    const file = path.join(dir, 'config.json');
    if (content !== undefined) fs.writeFileSync(file, content);
    return file;
}

test('the bundled twofa folder exists and loads as a panel module', () => {
    const folder = bundled.folderOf('twofa');
    assert.ok(path.isAbsolute(folder));
    const quiet = { info() {}, warn() {} };
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-bm-data-'));
    const { modules, problems } = loadModules([{ path: folder, options: {} }], { verify: false, unsafeInProcessForTests: true, log: quiet, dataDir });
    assert.deepEqual(problems, []);
    assert.equal(modules[0].id, 'twofa');
});

test('enable adds the folder once, disable removes it, other keys stay', () => {
    const file = tmpConfig(JSON.stringify({ persona: 'invisible', modules: [] }));
    assert.equal(bundled.setBundled(file, 'twofa', true).changed, true);
    assert.equal(bundled.setBundled(file, 'twofa', true).changed, false);
    assert.equal(bundled.isEnabled(file, 'twofa'), true);
    let raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(raw.persona, 'invisible');
    assert.equal(raw.modules.length, 1);
    assert.equal(bundled.setBundled(file, 'twofa', false).changed, true);
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(raw.modules, []);
});

test('works when config.json does not exist yet, and keeps other modules', () => {
    const file = tmpConfig();
    bundled.setBundled(file, 'twofa', true);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).modules.length, 1);

    const other = tmpConfig(JSON.stringify({ modules: [{ path: '/opt/other', options: { a: 1 } }] }));
    bundled.setBundled(other, 'twofa', true);
    bundled.setBundled(other, 'twofa', false);
    assert.deepEqual(JSON.parse(fs.readFileSync(other, 'utf8')).modules, [{ path: '/opt/other', options: { a: 1 } }]);
});

test('unknown names and a broken config.json are refused without writing', () => {
    const file = tmpConfig('{ not json');
    assert.throws(() => bundled.setBundled(file, 'twofa', true), /not valid JSON/);
    assert.equal(fs.readFileSync(file, 'utf8'), '{ not json');
    assert.throws(() => bundled.folderOf('../etc'), /Unknown bundled module/);
    assert.throws(() => bundled.folderOf('constructor'), /Unknown bundled module/);
});

test('the 2FA page is built in: added without being listed, once, and switched off by twofa.enabled', () => {
    const { validate } = require('../src/config');
    const on = bundled.withBuiltins(validate({}));
    assert.equal(on.length, 1);
    assert.equal(on[0].path, bundled.folderOf('twofa'));
    assert.deepEqual(on[0].grant, ['twofa']);
    // already listed by the owner: not loaded twice
    assert.equal(bundled.withBuiltins(validate({ modules: [{ path: bundled.folderOf('twofa'), options: {} }] })).length, 1);
    // switched off
    assert.equal(bundled.withBuiltins(validate({ twofa: { enabled: false } })).length, 0);
    // other modules stay, built-in comes after them
    assert.deepEqual(bundled.withBuiltins(validate({ modules: [{ path: '/opt/other' }] })).map((m) => m.path), ['/opt/other', bundled.folderOf('twofa')]);
    assert.throws(() => validate({ twofa: { enabled: 'yes' } }), /twofa/);
    assert.throws(() => validate({ twofa: { enable: true } }), /twofa/);
});

test('every bundled module can be switched on by `module enable` (the grant it asks for passes the config check), and off again', () => {
    const os = require('node:os');
    for (const name of bundled.names()) {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-enable-'));
        try {
            const file = path.join(dir, 'config.json');
            assert.equal(bundled.setBundled(file, name, true).changed, true, name);
            assert.equal(bundled.isEnabled(file, name), true, name);
            assert.equal(bundled.setBundled(file, name, false).changed, true, name);
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
});

test('a module from outside still cannot be given the network capability by listing it in "grant"', () => {
    const caps = require('../src/capabilities');
    assert.ok(!caps.COMMUNITY_CAPABILITIES.includes('network'));
});
